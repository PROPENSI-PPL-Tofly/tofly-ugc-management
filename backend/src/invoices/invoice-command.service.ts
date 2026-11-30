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
import { AuditLogger, type AuditEntry } from '../audit/audit-logger.js';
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
  withReplacedAdjustment,
  withoutAdjustment,
  adjustmentDto,
  savedSnapshot,
  sumAdjustments,
  toInvoiceContent,
  toInvoiceContract,
} from './invoice-rows.js';
import { invoiceState, type InvoiceState } from './invoice-lifecycle.js';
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
  | 'invoice_adjustment_changes'
  | '$queryRaw'
  | '$transaction'
>;

/** What the controller needs to change an invoice. */
export interface InvoiceCommands {
  addAdjustment(
    contractId: string,
    input: ManualAdjustmentInput,
    actorUserId: string,
  ): Promise<
    InvoiceAdjustmentDto & { invoiceStatus: AdjustableStatus; version: number }
  >;

  /** PBI-32 (32.2): an adjustment at a new amount and reason, until the creator acknowledges (AC 6). */
  updateAdjustment(
    contractId: string,
    adjustmentId: string,
    input: ManualAdjustmentInput,
    actorUserId: string,
    now?: Date,
  ): Promise<AdjustmentChangeResult>;

  /** PBI-32 (32.2): an adjustment taken off the invoice, until the creator acknowledges (AC 6, 7). */
  deleteAdjustment(
    contractId: string,
    adjustmentId: string,
    actorUserId: string,
    now?: Date,
  ): Promise<AdjustmentChangeResult>;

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
  /** The invoice's version after the change, the one an acknowledgement must name. */
  version: number;
}

/** What an adjustment edit or delete answers (AC 9). */
export interface AdjustmentChangeResult {
  invoiceStatus: AdjustableStatus;
  /** The invoice's version after the change, the one an acknowledgement must name. */
  version: number;
  /** The adjustment as it now stands; null once deleted. */
  adjustment: InvoiceAdjustmentDto | null;
  /** The frozen snapshot as it now stands; null while the invoice still runs. */
  snapshot: InvoiceSnapshotDto | null;
}

/** The invoice a change works on, read under the contract lock. */
const LOCKED_INVOICE_SELECT = {
  id: true,
  status: true,
  version: true,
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
} satisfies Prisma.invoicesSelect;

type LockedInvoice = Prisma.invoicesGetPayload<{
  select: typeof LOCKED_INVOICE_SELECT;
}>;

/** An adjustment as an edit or delete reads it. */
type SavedAdjustment = Prisma.invoice_adjustmentsGetPayload<{
  select: typeof INVOICE_ADJUSTMENT_SELECT;
}>;

/** What one change will do, worked out from what was read before anything is written. */
interface InvoiceChangePlan<R> {
  /** The frozen snapshot as it will stand, when the change moves it. */
  snapshot?: InvoiceSnapshotDto;
  /** Writes the change's own rows, once the invoice's version is claimed. */
  write?: (tx: Prisma.TransactionClient) => Promise<unknown>;
  /** The Log Aktivitas entry; the invoice and its creator are filled in by changeInvoice. */
  audit: Pick<AuditEntry, 'action' | 'oldValues' | 'newValues' | 'note'>;
  result: R;
}

/** One change to an invoice for changeInvoice: who may make it, and what it does. */
interface InvoiceChange<R> {
  /** Throws why the invoice's state refuses the change. */
  allowed(state: InvoiceState): void;
  plan(
    tx: Prisma.TransactionClient,
    invoice: LockedInvoice,
  ): Promise<InvoiceChangePlan<R>>;
}

function adjustmentNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'ADJUSTMENT_NOT_FOUND',
    message: 'Penyesuaian tidak ditemukan',
  });
}

/** A Final invoice's snapshot, refused rather than rebuilt from a guess when it cannot be read. */
function frozenSnapshot(snapshot: Prisma.JsonValue): InvoiceSnapshotDto {
  const read = savedSnapshot(snapshot);
  if (!read) {
    throw codeError(
      'INVOICE_SNAPSHOT_UNREADABLE',
      'Rincian invoice tidak dapat dibaca',
    );
  }
  return read;
}

/** An amount as the database keeps it. */
function decimal(amount: number): Prisma.Decimal {
  return new Prisma.Decimal(amount.toFixed(2));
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
    private readonly notifier: Pick<
      CreatorNotifier,
      'invoiceFinalized'
    > = noCreatorEmail,
  ) {}

  async addAdjustment(
    contractId: string,
    input: ManualAdjustmentInput,
    actorUserId: string,
  ): Promise<
    InvoiceAdjustmentDto & { invoiceStatus: AdjustableStatus; version: number }
  > {
    return this.prisma.$transaction(
      async (tx) => {
        await lockContractRow(tx, contractId);
        await this.requireContract(tx, contractId);

        const invoice = await tx.invoices.upsert({
          where: { contract_id: contractId },
          create: { contract_id: contractId },
          update: {},
          select: { id: true, status: true, snapshot: true, version: true },
        });

        invoiceState(invoice.status).assertCanAdjust();

        const saved = await tx.invoice_adjustments.create({
          data: {
            invoice_id: invoice.id,
            amount: decimal(input.amount),
            reason: input.reason,
            actor_user_id: actorUserId,
          },
          select: INVOICE_ADJUSTMENT_SELECT,
        });

        const adjustment = adjustmentDto(saved);
        const frozen = invoice.status === 'finalized';
        const version = invoice.version + 1;

        // Frozen numbers move only here, and only while nobody has acknowledged them; either way
        // the version moves, so a creator who read the old amount reads again (PBI-32 AC 11).
        const updated = await tx.invoices.updateMany({
          where: {
            id: invoice.id,
            status: invoice.status,
            version: invoice.version,
          },
          data: {
            version,
            ...(frozen && {
              snapshot: withAdjustment(
                invoice.snapshot as unknown as AdjustableSnapshot,
                adjustment,
              ) as unknown as Prisma.InputJsonValue,
            }),
          },
        });
        if (updated.count !== 1) {
          throw codeError('INVOICE_FINALIZED', 'Invoice sudah difinalisasi');
        }
        // Still running in the database; the API names it as the pipeline does.
        return {
          ...adjustment,
          invoiceStatus: frozen ? 'finalized' : 'accruing',
          version,
        };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  async updateAdjustment(
    contractId: string,
    adjustmentId: string,
    input: ManualAdjustmentInput,
    actorUserId: string,
    now?: Date,
  ): Promise<AdjustmentChangeResult> {
    return this.changeAdjustment(
      contractId,
      adjustmentId,
      actorUserId,
      (saved, invoiceId) => {
        const before = adjustmentDto(saved);
        const after = { ...before, amount: input.amount, reason: input.reason };
        return {
          after,
          snapshotOf: (snapshot) => withReplacedAdjustment(snapshot, after),
          action: 'invoice_adjustment_updated',
          note: `Penyesuaian: ${input.reason}`,
          write: async (tx) => {
            await tx.invoice_adjustments.update({
              where: { id: saved.id },
              data: { amount: decimal(input.amount), reason: input.reason },
            });
            await tx.invoice_adjustment_changes.create({
              data: {
                invoice_id: invoiceId,
                adjustment_id: saved.id,
                action: 'updated',
                old_amount: saved.amount,
                new_amount: decimal(input.amount),
                reason: input.reason,
                old_reason: saved.reason,
                adjustment_created_at: saved.created_at,
                actor_user_id: actorUserId,
                created_at: landedAt(now),
              },
            });
          },
        };
      },
    );
  }

  async deleteAdjustment(
    contractId: string,
    adjustmentId: string,
    actorUserId: string,
    now?: Date,
  ): Promise<AdjustmentChangeResult> {
    return this.changeAdjustment(
      contractId,
      adjustmentId,
      actorUserId,
      (saved, invoiceId) => ({
        after: null,
        snapshotOf: (snapshot) => withoutAdjustment(snapshot, saved.id),
        action: 'invoice_adjustment_deleted',
        // A delete asks for no reason of its own: the history keeps what the adjustment was for.
        note: `Penyesuaian dihapus: ${saved.reason}`,
        write: async (tx) => {
          await tx.invoice_adjustments.delete({ where: { id: saved.id } });
          await tx.invoice_adjustment_changes.create({
            data: {
              invoice_id: invoiceId,
              adjustment_id: saved.id,
              action: 'deleted',
              old_amount: saved.amount,
              new_amount: null,
              reason: saved.reason,
              old_reason: saved.reason,
              adjustment_created_at: saved.created_at,
              actor_user_id: actorUserId,
              created_at: landedAt(now),
            },
          });
        },
      }),
    );
  }

  /**
   * An edit or a delete of one adjustment: found only within the invoice the path names (OWASP
   * A01), refused once the creator acknowledged (AC 12), and on a Final invoice moving the frozen
   * list and total with it (AC 9).
   */
  private changeAdjustment(
    contractId: string,
    adjustmentId: string,
    actorUserId: string,
    describe: (
      saved: SavedAdjustment,
      invoiceId: string,
    ) => {
      after: InvoiceAdjustmentDto | null;
      snapshotOf: (snapshot: InvoiceSnapshotDto) => InvoiceSnapshotDto;
      action: 'invoice_adjustment_updated' | 'invoice_adjustment_deleted';
      note: string;
      write: (tx: Prisma.TransactionClient) => Promise<void>;
    },
  ): Promise<AdjustmentChangeResult> {
    return this.changeInvoice(contractId, actorUserId, {
      allowed: (state) => state.assertCanChangeAdjustments(),
      plan: async (tx, invoice) => {
        const saved = await tx.invoice_adjustments.findFirst({
          where: { id: adjustmentId, invoice_id: invoice.id },
          select: INVOICE_ADJUSTMENT_SELECT,
        });
        if (!saved) throw adjustmentNotFound();

        const change = describe(saved, invoice.id);
        // A running invoice has no snapshot: its total is still worked out live.
        const frozen =
          invoice.snapshot === null ? null : frozenSnapshot(invoice.snapshot);
        const snapshot = frozen && change.snapshotOf(frozen);

        return {
          snapshot: snapshot ?? undefined,
          write: change.write,
          audit: {
            action: change.action,
            oldValues: {
              amount: saved.amount.toNumber(),
              ...(frozen && { total: frozen.total }),
            },
            newValues: {
              amount: change.after?.amount ?? null,
              ...(snapshot && { total: snapshot.total }),
            },
            note: change.note,
          },
          result: {
            invoiceStatus: invoiceState(invoice.status)
              .pipelineStatus as AdjustableStatus,
            adjustment: change.after,
            snapshot,
          },
        };
      },
    });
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

        const invoiceContract = toInvoiceContract({
          id: contract.id,
          start_date: contract.start_date,
          end_date: contract.end_date,
          content_quota: contract.content_quota,
          fixed_rate: contract.fixed_rate,
        });

        assertContractEnded(invoiceContract, today);

        const invoice = await tx.invoices.upsert({
          where: { contract_id: contractId },
          create: { contract_id: contractId },
          update: {},
          select: { id: true, status: true, version: true },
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
          where: {
            id: invoice.id,
            status: 'running',
            version: invoice.version,
          },
          data: {
            status: 'finalized',
            // The frozen amount is new: whoever read the invoice before reads it again (PBI-32).
            version: invoice.version + 1,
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
    now?: Date,
  ): Promise<LineCorrectionResult> {
    return this.changeLine(
      contractId,
      actorUserId,
      (snapshot) =>
        correctLine(snapshot, key, input, {
          actorId: actorUserId,
          at: landedAt(now),
        }),
      (line) => `${lineLabel(key, line.contentName)}: ${input.reason}`,
    );
  }

  async revertLine(
    contractId: string,
    key: LineKey,
    actorUserId: string,
    now?: Date,
  ): Promise<LineCorrectionResult> {
    return this.changeLine(
      contractId,
      actorUserId,
      (snapshot) =>
        revertLine(snapshot, key, { actorId: actorUserId, at: landedAt(now) }),
      (line) =>
        `${lineLabel(key, line.contentName)}: dikembalikan ke hitungan sistem`,
    );
  }

  /** One penalty or bonus line of a Final invoice changed in place on its snapshot (AC 5). */
  private changeLine(
    contractId: string,
    actorUserId: string,
    change: (snapshot: InvoiceSnapshotDto) => LineChange<InvoiceSnapshotDto>,
    note: (line: InvoiceLine) => string,
  ): Promise<LineCorrectionResult> {
    return this.changeInvoice(contractId, actorUserId, {
      allowed: (state) => state.assertCanCorrectLines(),
      plan: async (_tx, invoice) => {
        const snapshot = frozenSnapshot(invoice.snapshot);
        const changed = change(snapshot);
        return {
          snapshot: changed.snapshot,
          audit: {
            action: 'invoice_line_corrected',
            oldValues: { total: snapshot.total, amount: changed.oldAmount },
            newValues: {
              total: changed.snapshot.total,
              amount: changed.newAmount,
            },
            note: note(changed.line),
          },
          result: {
            invoiceStatus: 'finalized' as const,
            line: changed.line,
            snapshot: changed.snapshot,
          },
        };
      },
    });
  }

  /**
   * Every change to what an invoice pays after it opened, as one template (PBI-32): lock the
   * contract, read the invoice, ask its state, work the change out, then claim the next version
   * with an update guarded on the status and version that were read. Only once that claim holds
   * are the change's own rows and its Log Aktivitas entry written, all in the one transaction, so
   * they land together or not at all (OWASP A08, A09:2025). An acknowledgement that names the old
   * version is refused from then on (AC 11).
   */
  private async changeInvoice<R>(
    contractId: string,
    actorUserId: string,
    change: InvoiceChange<R>,
  ): Promise<R & { version: number }> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockContractRow(tx, contractId);
        const invoice = await tx.invoices.findUnique({
          where: { contract_id: contractId },
          select: LOCKED_INVOICE_SELECT,
        });

        if (!invoice) {
          await this.requireContract(tx, contractId);
          // A contract nobody has adjusted or finalized has no invoice row: it is still running.
          change.allowed(invoiceState('running'));
          // Of the changes run here only an adjustment's is open to a running invoice, and a contract
          // with no row has no adjustment to change.
          throw adjustmentNotFound();
        }
        change.allowed(invoiceState(invoice.status));

        const plan = await change.plan(tx, invoice);
        const version = invoice.version + 1;
        const claimed = await tx.invoices.updateMany({
          where: {
            id: invoice.id,
            status: invoice.status,
            version: invoice.version,
          },
          data: {
            version,
            ...(plan.snapshot && {
              snapshot: plan.snapshot as unknown as Prisma.InputJsonValue,
            }),
          },
        });
        if (claimed.count !== 1) {
          // The creator acknowledged after the read above: the amount they accepted stays (AC 12).
          throw codeError(
            'INVOICE_ALREADY_ACKNOWLEDGED',
            'Invoice sudah di-acknowledge',
          );
        }

        await plan.write?.(tx);

        const creator = invoice.contracts.creators;
        await this.audit.recordBy(tx, actorUserId, {
          ...plan.audit,
          target: { id: invoice.id, label: `Invoice ${joinName(creator)}` },
          creatorId: creator.id,
        });

        return { ...plan.result, version };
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

/**
 * When a change to an invoice happened: read inside the transaction once the contract lock is
 * held, so of two changes queued on it the later one is dated later (PBI-32 AC 8). A test pins it.
 */
function landedAt(now: Date | undefined): Date {
  return now ?? new Date();
}
