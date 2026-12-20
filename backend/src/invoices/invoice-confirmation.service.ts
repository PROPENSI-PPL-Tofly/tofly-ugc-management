import {
  ADMIN_NOTIFIER,
  noAdminEmail,
  type AdminNotifier,
} from '../email/admin-notifier.js';
import {
  CREATOR_NOTIFIER,
  noCreatorEmail,
  type CreatorNotifier,
} from '../email/creator-notifier.js';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { AuditAction } from '../audit/audit-actions.js';
import { AuditLogger } from '../audit/audit-logger.js';
import { joinName } from '../creators/evergreen.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  AcknowledgedInvoiceDto,
  PaidInvoiceDto,
} from './dto/invoice-confirmation.dto.js';
import {
  invoiceState,
  type InvoiceLifecycleStatus,
  type InvoiceState,
} from './invoice-lifecycle.js';
import { nextDocumentNumber, type DocumentKind } from './invoice-number.js';

// The creator's two moves on their own invoice (PBI-13, 13.1): acknowledging the amount the admin
// froze, and confirming the payment arrived. The admin's moves live elsewhere: finalizing in
// InvoiceCommandService (PBI-12), the payment proof in PaymentProofService (13.2).

/** The database operations this service uses. */
type ConfirmationTransaction = Pick<
  PrismaService,
  'invoices' | 'audit_logs' | '$queryRaw'
>;

export type InvoiceConfirmationClient = Pick<
  PrismaService,
  'contracts' | 'invoices'
> & {
  $transaction<T>(
    work: (tx: ConfirmationTransaction) => Promise<T>,
  ): Promise<T>;
};

/** One move of the creator: the step it leaves, the step it reaches and what it records. */
interface CreatorMove {
  from: InvoiceLifecycleStatus;
  to: InvoiceLifecycleStatus;
  // What "Log Aktivitas" calls this move (PBI-23).
  auditAction: AuditAction;
  /** Whether the state the invoice is in allows the move; throws the reason when not. */
  allowedFrom(state: InvoiceState): void;
  /** The document the move issues, and the column its number goes in (PBI-31). */
  issues: { kind: DocumentKind; column: 'invoice_number' | 'receipt_number' };
  /** The columns that keep who made the move and when. */
  stamp(
    actorUserId: string,
    at: Date,
  ): {
    acknowledged_at?: Date;
    acknowledged_by?: string;
    paid_at?: Date;
    paid_by?: string;
  };
}

const ACKNOWLEDGE: CreatorMove = {
  from: 'finalized',
  to: 'creator_acked',
  auditAction: 'invoice_acknowledged',
  allowedFrom: (state) => state.assertCanAcknowledge(),
  // The invoice is issued once acknowledged: no adjustment can change it after.
  issues: { kind: 'invoice', column: 'invoice_number' },
  stamp: (actorUserId, at) => ({
    acknowledged_at: at,
    acknowledged_by: actorUserId,
  }),
};

const CONFIRM_RECEIPT: CreatorMove = {
  from: 'payment_uploaded',
  to: 'paid',
  auditAction: 'payment_confirmed',
  allowedFrom: (state) => state.assertCanConfirmReceipt(),
  issues: { kind: 'receipt', column: 'receipt_number' },
  stamp: (actorUserId, at) => ({ paid_at: at, paid_by: actorUserId }),
};

/** Thrown inside the move's transaction to roll it back when the guarded update changed nothing. */
const LOST_MOVE = Symbol('LOST_MOVE');

@Injectable()
export class InvoiceConfirmationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: InvoiceConfirmationClient,
    @Optional()
    @Inject(AuditLogger)
    private readonly audit: AuditLogger = new AuditLogger(),
    @Optional()
    @Inject(CREATOR_NOTIFIER)
    private readonly notifier: Pick<
      CreatorNotifier,
      'invoicePaid'
    > = noCreatorEmail,
    @Optional()
    @Inject(ADMIN_NOTIFIER)
    private readonly admins: Pick<
      AdminNotifier,
      'invoiceAcknowledged'
    > = noAdminEmail,
  ) {}

  /**
   * The creator accepts the frozen amount: Finalized → Acknowledged. `readVersion` is the version of
   * the invoice they read; one the Admin changed since is refused (PBI-32 AC 11).
   */
  async acknowledge(
    contractId: string,
    creatorId: string,
    readVersion: number,
    now = new Date(),
  ): Promise<AcknowledgedInvoiceDto> {
    await this.move(ACKNOWLEDGE, contractId, creatorId, now, readVersion);
    // PBI-11 (AC 5, AC 9): every Admin hears the proof can be uploaded; never failing the move.
    await this.admins.invoiceAcknowledged({ contractId });
    return {
      invoiceStatus: 'creator_acked',
      acknowledgedAt: now.toISOString(),
    };
  }

  /** The creator says the payment arrived: Payment Proof Uploaded → Paid. */
  async confirmReceipt(
    contractId: string,
    creatorId: string,
    now = new Date(),
  ): Promise<PaidInvoiceDto> {
    await this.move(CONFIRM_RECEIPT, contractId, creatorId, now);
    // PBI-11 (AC 1, AC 3, AC 9): once Paid is saved; the email never fails the confirmation.
    await this.notifier.invoicePaid({ creatorId, contractId, paidAt: now });
    return { invoiceStatus: 'paid', paidAt: now.toISOString() };
  }

  /**
   * Checks the contract is the creator's, asks the invoice's state whether the move is allowed,
   * then moves it with one update guarded on the status it was read in: of two moves at once,
   * the second changes nothing and is told where the invoice now stands. The document the move
   * issues takes its number in the same transaction, so a lost move gives the number back. With a
   * `readVersion`, the update is guarded on that version too, so an Admin's change landing between
   * the creator's read and this move refuses it (PBI-32 AC 11).
   */
  private async move(
    move: CreatorMove,
    contractId: string,
    creatorId: string,
    now: Date,
    readVersion?: number,
  ): Promise<void> {
    const changedSince = (version: number | undefined) =>
      readVersion !== undefined && version !== readVersion;

    const contract = await this.prisma.contracts.findUnique({
      where: { id: contractId },
      select: {
        creator_id: true,
        creators: {
          select: {
            user_id: true,
            first_name: true,
            middle_name: true,
            last_name: true,
          },
        },
        invoice: { select: { id: true, status: true, version: true } },
      },
    });

    if (!contract) {
      throw new NotFoundException({
        code: 'INVOICE_NOT_FOUND',
        message: 'Invoice tidak ditemukan',
      });
    }
    if (contract.creator_id !== creatorId) {
      throw new ForbiddenException({
        code: 'INVOICE_ACCESS_DENIED',
        message: 'Akses ditolak',
      });
    }

    // A contract nobody has adjusted or finalized has no invoice row yet: it is still running.
    move.allowedFrom(invoiceState(contract.invoice?.status ?? 'running'));

    // Both moves start from a status only a saved invoice row can have, so the row exists here.
    const invoiceId = contract.invoice!.id;
    // Refused before any number is taken: what the creator read is no longer what it says.
    if (changedSince(contract.invoice!.version)) throw invoiceChanged();
    const creatorName = joinName(contract.creators);

    // The move, its document number and its "Log Aktivitas" entry land or fail together
    // (PBI-31, PBI-23, OWASP A09:2025).
    const moved = await this.prisma
      .$transaction(async (tx) => {
        const number = await nextDocumentNumber(tx, move.issues.kind, now);
        const result = await tx.invoices.updateMany({
          where: {
            contract_id: contractId,
            status: move.from,
            ...(readVersion !== undefined && { version: readVersion }),
          },
          data: {
            status: move.to,
            ...move.stamp(contract.creators.user_id, now),
            [move.issues.column]: number,
          },
        });
        if (result.count !== 1) {
          // Rolls the number back with the transaction; answered below as a lost move.
          throw LOST_MOVE;
        }
        await this.audit.record(tx, {
          actor: {
            userId: contract.creators.user_id,
            name: creatorName,
            role: 'creator',
          },
          action: move.auditAction,
          target: { id: invoiceId, label: `Invoice ${creatorName}` },
          creatorId,
          oldValues: { status: move.from },
          newValues: { status: move.to },
        });
        return true;
      })
      .catch((error: unknown) => {
        if (error === LOST_MOVE) return false;
        throw error;
      });

    if (!moved) {
      const current = await this.prisma.invoices.findUnique({
        where: { contract_id: contractId },
        select: { status: true, version: true },
      });
      move.allowedFrom(invoiceState(current?.status ?? 'running'));
      // Still open to the move, so the row is there (a missing one reads as running and is refused
      // above) and what moved meanwhile is the amount.
      if (changedSince(current!.version)) throw invoiceChanged();
      throw new ConflictException({
        code: 'INVOICE_STATUS_CHANGED',
        message: 'Status invoice berubah. Muat ulang lalu coba lagi.',
      });
    }
  }
}

/** PBI-32 AC 11: the Admin changed the invoice after the creator read it. */
function invoiceChanged(): ConflictException {
  return new ConflictException({
    code: 'INVOICE_CHANGED',
    message: 'Invoice baru saja diubah Admin. Cek lagi sebelum konfirmasi.',
  });
}
