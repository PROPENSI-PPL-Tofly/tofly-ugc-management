import {
  CREATOR_NOTIFIER,
  noCreatorEmail,
  type CreatorNotifier,
} from '../email/creator-notifier.js';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditLogger } from '../audit/audit-logger.js';
import { jakartaDay, joinName } from '../creators/evergreen.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  InvoiceAdjustmentDto,
  InvoiceSnapshotDto,
} from './dto/invoice-list.dto.js';
import {
  CONTENT_SELECT,
  INVOICE_ADJUSTMENT_SELECT,
  adjustedTotals,
  type AdjustableSnapshot,
  withAdjustment,
  adjustmentDto,
  savedSnapshot,
  sumAdjustments,
  toInvoiceContent,
  toInvoiceContract,
} from './invoice-rows.js';
import { invoiceState } from './invoice-lifecycle.js';
import type { ManualAdjustmentInput } from './manual-adjustment.js';
import { calculateInvoice } from './invoice-calculator.js';
import { lockContractRow } from './contract-lock.js';
import { contractLastDay } from './invoice-days.js';
import { settleForFinalize } from './invoice-settlement.js';
import type { FinalizeRequest } from './finalize-request.js';
import { RATE_FORMULA_SOURCE, type RateFormulaSource } from './rate-formula.js';
import {
  LAST_SYNC,
  lastSyncReport,
  type LastSync,
  type LastSyncDto,
} from './last-sync.js';
import { lockDeliveredLinks, toFrozenLink } from './frozen-links.js';
import { bonusDataGaps, type BonusDataGapsDto } from './bonus-data-gaps.js';
import type { InvoiceLine } from './invoice-component.js';
import {
  correctLine,
  revertLine,
  type LineChange,
  type LineCorrectionInput,
  type LineKey,
} from './line-correction.js';

// The admin's commands on a running invoice (PBI-12): recording a manual adjustment and
// finalizing the invoice into its frozen snapshot. The reads stay in InvoicesService. This is
// Command Query Separation within the service layer only: there is no command bus and no
// separate read model, and both sides use the same tables. Each command locks the contract row
// first, inside one transaction, so the commands on one contract run one after the other.

/** The database operations the commands use. */
export type InvoiceCommandClient = Pick<
  PrismaService,
  | 'contracts'
  | 'invoices'
  | 'invoice_adjustments'
  | '$queryRaw'
  | '$transaction'
>;

/** What the controller needs to change an invoice. */
export interface InvoiceCommands {
  addAdjustment(
    contractId: string,
    input: ManualAdjustmentInput,
    actorUserId: string,
  ): Promise<InvoiceAdjustmentDto & { invoiceStatus: AdjustableStatus }>;

  finalize(
    contractId: string,
    finalizedBy: string,
    today?: Date,
    request?: FinalizeRequest,
  ): Promise<{
    invoiceStatus: 'finalized';
    adjustments: InvoiceAdjustmentDto[];
    snapshot: InvoiceSnapshotDto;
    /** How the last sync before freezing went (AC 8). */
    lastSync: LastSyncDto;
    /** The links the bonus still waited on when it was frozen (AC 9). */
    bonusDataGaps: BonusDataGapsDto;
  }>;

  /** PBI-32: one frozen penalty or bonus line at a new amount; 0 removes it (AC 2). */
  correctLine(
    contractId: string,
    key: LineKey,
    input: LineCorrectionInput,
    actorUserId: string,
    now?: Date,
  ): Promise<LineCorrectionResult>;

  /** PBI-32: one corrected line back at the amount Finalize froze (AC 4). */
  revertLine(
    contractId: string,
    key: LineKey,
    actorUserId: string,
    now?: Date,
  ): Promise<LineCorrectionResult>;
}

/** What a line correction answers: the line as it now stands and the snapshot around it (AC 9). */
export interface LineCorrectionResult {
  invoiceStatus: 'finalized';
  line: InvoiceLine;
  snapshot: InvoiceSnapshotDto;
}

/** How Log Aktivitas names a line, e.g. Penalti "Review Serum" or Bonus Performa "X" (TikTok). */
function lineLabel(key: LineKey, contentName: string): string {
  if (key.component === 'penalty') return `Penalti "${contentName}"`;
  const platform = key.platform === 'tiktok' ? 'TikTok' : 'Instagram';
  return `Bonus Performa "${contentName}" (${platform})`;
}

/** A finalize with no body: the admin has not accepted freezing a pending performance bonus. */
const NO_PENDING_BONUS_ACCEPTED: Readonly<FinalizeRequest> = Object.freeze({
  acceptPendingBonus: false,
});

/** What an invoice can be while an adjustment lands on it. */
type AdjustableStatus = 'accruing' | 'finalized';

function codeError(code: string, message: string): ConflictException {
  return new ConflictException({ code, message });
}

// An early end counts: the contract stops on the day access was revoked.
function assertContractEnded(
  contract: Parameters<typeof contractLastDay>[0],
  today: Date,
): void {
  if (jakartaDay(today) <= contractLastDay(contract)) {
    throw codeError('CONTRACT_NOT_ENDED', 'Kontrak belum berakhir');
  }
}

@Injectable()
export class InvoiceCommandService implements InvoiceCommands {
  constructor(
    @Inject(PrismaService) private readonly prisma: InvoiceCommandClient,
    @Inject(RATE_FORMULA_SOURCE) private readonly formulas: RateFormulaSource,
    @Inject(LAST_SYNC) private readonly lastSync: LastSync,
    @Optional()
    @Inject(AuditLogger)
    private readonly audit: AuditLogger = new AuditLogger(),
    @Optional()
    @Inject(CREATOR_NOTIFIER)
    private readonly notifier: Pick<CreatorNotifier, 'invoiceFinalized'> = noCreatorEmail,
  ) {}

  async addAdjustment(
    contractId: string,
    input: ManualAdjustmentInput,
    actorUserId: string,
  ): Promise<InvoiceAdjustmentDto & { invoiceStatus: AdjustableStatus }> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockContractRow(tx, contractId);
        await this.requireContract(tx, contractId);

        const invoice = await tx.invoices.upsert({
          where: { contract_id: contractId },
          create: { contract_id: contractId },
          update: {},
          select: { id: true, status: true, snapshot: true },
        });

        invoiceState(invoice.status).assertCanAdjust();

        const saved = await tx.invoice_adjustments.create({
          data: {
            invoice_id: invoice.id,
            amount: new Prisma.Decimal(input.amount.toFixed(2)),
            reason: input.reason,
            actor_user_id: actorUserId,
          },
          select: INVOICE_ADJUSTMENT_SELECT,
        });

        const adjustment = adjustmentDto(saved);
        if (invoice.status === 'running') {
          // Still running in the database; the API names it as the pipeline does.
          return { ...adjustment, invoiceStatus: 'accruing' };
        }

        // Frozen numbers move only here, and only while nobody has acknowledged them.
        const updated = await tx.invoices.updateMany({
          where: { id: invoice.id, status: 'finalized' },
          data: {
            snapshot: withAdjustment(
              invoice.snapshot as unknown as AdjustableSnapshot,
              adjustment,
            ) as unknown as Prisma.InputJsonValue,
          },
        });
        if (updated.count !== 1) {
          throw codeError('INVOICE_FINALIZED', 'Invoice sudah difinalisasi');
        }
        return { ...adjustment, invoiceStatus: 'finalized' };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  // A first look, without a lock, so a refused Finalize never reaches the platforms and moves
  // nothing. The transaction checks both again under the lock, and that check is the one that
  // holds.
  private async assertFinalizable(
    contractId: string,
    today: Date,
  ): Promise<void> {
    const contract = await this.prisma.contracts.findUnique({
      where: { id: contractId },
      select: {
        id: true,
        start_date: true,
        end_date: true,
        content_quota: true,
        fixed_rate: true,
        invoice: { select: { status: true } },
      },
    });
    if (!contract) this.contractNotFound();

    const { invoice, ...row } = contract;
    assertContractEnded(toInvoiceContract(row), today);
    if (invoice) {
      invoiceState(invoice.status).assertCanFinalize();
    }
  }

  async finalize(
    contractId: string,
    /** The admin who freezes the invoice, from the session. */
    finalizedBy: string,
    today = new Date(),
    request: FinalizeRequest = NO_PENDING_BONUS_ACCEPTED,
  ): Promise<{
    invoiceStatus: 'finalized';
    adjustments: InvoiceAdjustmentDto[];
    snapshot: InvoiceSnapshotDto;
    /** How the last sync before freezing went (AC 8). */
    lastSync: LastSyncDto;
    /** The links the bonus still waited on when it was frozen (AC 9). */
    bonusDataGaps: BonusDataGapsDto;
  }> {
    const formula = await this.formulas.current();
    await this.assertFinalizable(contractId, today);
    // The platforms are asked first, outside the transaction: a sync takes up to 20 s and must
    // never hold the contract lock every other command on this contract waits for (AC 7).
    const synced = await this.lastSync.beforeFinalize(contractId);

    const finalized = await this.prisma.$transaction(
      async (tx) => {
        await lockContractRow(tx, contractId);
        // Read after the lock, so a manual entry queued on it has committed; share-locked, so no
        // sync writes a number between here and the commit (AC 10-11).
        const links = (await lockDeliveredLinks(tx, contractId)).map(
          toFrozenLink,
        );

        const contract = await tx.contracts.findUnique({
          where: { id: contractId },
          select: {
            id: true,
            start_date: true,
            end_date: true,
            content_quota: true,
            fixed_rate: true,
            creators: {
              select: {
                id: true,
                first_name: true,
                middle_name: true,
                last_name: true,
              },
            },
            contents: {
              select: CONTENT_SELECT,
              orderBy: { deadline: 'asc' },
            },
          },
        });

        if (!contract) this.contractNotFound();

        const invoiceContract = toInvoiceContract(
          {
            id: contract.id,
            start_date: contract.start_date,
            end_date: contract.end_date,
            content_quota: contract.content_quota,
            fixed_rate: contract.fixed_rate,
          },
        );

        assertContractEnded(invoiceContract, today);

        const invoice = await tx.invoices.upsert({
          where: { contract_id: contractId },
          create: { contract_id: contractId },
          update: {},
          select: { id: true, status: true },
        });

        invoiceState(invoice.status).assertCanFinalize();

        const breakdown = calculateInvoice({
          contract: invoiceContract,
          contents: contract.contents.map(toInvoiceContent),
          formula,
          today,
        });

        // The waiting links (AC 9), from the bonus calculated on the contract locked above.
        const gaps = bonusDataGaps(breakdown.components.performanceBonus);
        const settled = settleForFinalize(
          breakdown,
          request.acceptPendingBonus,
          gaps,
        );

        const adjustmentRows = await tx.invoice_adjustments.findMany({
          where: { invoice_id: invoice.id },
          select: INVOICE_ADJUSTMENT_SELECT,
          orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
        });

        const adjustments = adjustmentRows.map(adjustmentDto);
        const totals = adjustedTotals(
          settled.rawTotal,
          sumAdjustments(adjustments),
        );

        // today is the request's instant, not a day: the breakdown is as of it, so it is when
        // the invoice was finalized.
        const snapshot: InvoiceSnapshotDto = {
          ...settled.components,
          adjustments,
          ...totals,
          finalizedTotal: totals.total,
          finalizedAt: today.toISOString(),
          formula,
          performanceBonusPending: settled.performanceBonusPending,
          performanceLinks: links,
        };

        const updated = await tx.invoices.updateMany({
          where: { id: invoice.id, status: 'running' },
          data: {
            status: 'finalized',
            snapshot: snapshot as unknown as Prisma.InputJsonValue,
            finalized_at: today,
            finalized_by: finalizedBy,
          },
        });

        if (updated.count !== 1) {
          throw codeError('INVOICE_FINALIZED', 'Invoice sudah difinalisasi');
        }

        // Under the same lock, so an invoice is never frozen without its entry (OWASP A09:2025).
        await this.audit.recordBy(tx, finalizedBy, {
          action: 'invoice_finalized',
          target: {
            id: invoice.id,
            label: `Invoice ${joinName(contract.creators)}`,
          },
          creatorId: contract.creators.id,
          oldValues: { status: 'running' },
          newValues: { status: 'finalized', total: snapshot.total },
        });

        return {
          invoiceStatus: 'finalized' as const,
          adjustments,
          snapshot,
          lastSync: lastSyncReport(synced, links),
          bonusDataGaps: gaps,
        };
      },
      { isolationLevel: 'ReadCommitted' },
    );
    // PBI-11 (AC 1, AC 9): once frozen; the email never fails the Finalize.
    await this.notifier.invoiceFinalized({ contractId });
    return finalized;
  }

  async correctLine(
    contractId: string,
    key: LineKey,
    input: LineCorrectionInput,
    actorUserId: string,
    now = new Date(),
  ): Promise<LineCorrectionResult> {
    return this.changeLine(
      contractId,
      actorUserId,
      (snapshot) =>
        correctLine(snapshot, key, input, { actorId: actorUserId, at: now }),
      (line) => `${lineLabel(key, line.contentName)}: ${input.reason}`,
    );
  }

  async revertLine(
    contractId: string,
    key: LineKey,
    actorUserId: string,
    now = new Date(),
  ): Promise<LineCorrectionResult> {
    return this.changeLine(
      contractId,
      actorUserId,
      (snapshot) => revertLine(snapshot, key, { actorId: actorUserId, at: now }),
      (line) =>
        `${lineLabel(key, line.contentName)}: dikembalikan ke hitungan sistem`,
    );
  }

  // One locked transaction per line change, as an adjustment on a Final invoice: the snapshot
  // moves only while it is still Final, and its Log Aktivitas entry lands with it or not at all
  // (OWASP A08, A09:2025).
  private async changeLine(
    contractId: string,
    actorUserId: string,
    change: (
      snapshot: InvoiceSnapshotDto,
    ) => LineChange<InvoiceSnapshotDto>,
    note: (line: InvoiceLine) => string,
  ): Promise<LineCorrectionResult> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockContractRow(tx, contractId);
        const invoice = await tx.invoices.findUnique({
          where: { contract_id: contractId },
          select: {
            id: true,
            status: true,
            snapshot: true,
            contracts: {
              select: {
                creators: {
                  select: {
                    id: true,
                    first_name: true,
                    middle_name: true,
                    last_name: true,
                  },
                },
              },
            },
          },
        });

        if (!invoice) await this.requireContract(tx, contractId);
        // A contract nobody has adjusted or finalized has no invoice row: it is still running.
        invoiceState(invoice?.status ?? 'running').assertCanCorrectLines();
        // Only a saved row can be Final, so the row exists from here on.
        const row = invoice!;

        const snapshot = savedSnapshot(row.snapshot);
        if (!snapshot) {
          throw codeError(
            'INVOICE_SNAPSHOT_UNREADABLE',
            'Rincian invoice tidak dapat dibaca',
          );
        }

        const changed = change(snapshot);
        const updated = await tx.invoices.updateMany({
          where: { id: row.id, status: 'finalized' },
          data: {
            snapshot: changed.snapshot as unknown as Prisma.InputJsonValue,
          },
        });
        if (updated.count !== 1) {
          // The creator acknowledged after the read above: the amount they accepted stays (AC 12).
          throw codeError(
            'INVOICE_ALREADY_ACKNOWLEDGED',
            'Invoice sudah di-acknowledge',
          );
        }

        const creator = row.contracts.creators;
        await this.audit.recordBy(tx, actorUserId, {
          action: 'invoice_line_corrected',
          target: { id: row.id, label: `Invoice ${joinName(creator)}` },
          creatorId: creator.id,
          oldValues: { total: snapshot.total, amount: changed.oldAmount },
          newValues: {
            total: changed.snapshot.total,
            amount: changed.newAmount,
          },
          note: note(changed.line),
        });

        return {
          invoiceStatus: 'finalized' as const,
          line: changed.line,
          snapshot: changed.snapshot,
        };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  private async requireContract(
    tx: Prisma.TransactionClient,
    contractId: string,
  ): Promise<void> {
    const contract = await tx.contracts.findUnique({
      where: { id: contractId },
      select: { id: true },
    });

    if (!contract) this.contractNotFound();
  }

  private contractNotFound(): never {
    throw new NotFoundException({
      code: 'CONTRACT_NOT_FOUND',
      message: 'Kontrak tidak ditemukan',
    });
  }
}
