// From database rows to the calculator's plain inputs and back out to the table's item. Kept
// apart from the service so the mapping is tested on plain objects, without Nest or a mock
// database, and the service is left with loading rows and paging.

import { Prisma } from '@prisma/client';
import {
  ADMIN_ACCOUNT_SELECT,
  adminName,
  type AdminAccount,
} from '../contents/content-event-actors.js';
import { LINKS_AS_HANDED_IN } from '../contents/content-links.js';
import { effectiveState } from '../performance/link-performance.js';
import {
  CONNECTION_SELECT,
  isConnected,
  type AccountConnection,
} from '../performance/performance-links.js';
import { isFrozenLink, sourceOf } from './frozen-links.js';
import {
  contractStatus,
  currentContract,
  type MetricsContract,
} from '../creators/creator-metrics.js';
import type {
  InvoiceAdjustmentDto,
  InvoiceListItem,
  InvoiceSnapshotDto,
} from './dto/invoice-list.dto.js';
import { calculateInvoice } from './invoice-calculator.js';
import { contractLastDay } from './invoice-days.js';
import type { InvoiceContractStatus } from './invoice-filters.js';
import type {
  InvoiceContent,
  InvoiceContract,
  InvoiceLink,
} from './invoice-component.js';
import type { RateFormula } from './rate-formula.js';

/**
 * Only the columns an invoice is calculated from. Content is loaded afterwards
 * for the one contract per creator the table describes.
 */
export const INVOICE_SELECT = {
  id: true,
  first_name: true,
  middle_name: true,
  last_name: true,
  contracts: {
    select: {
      id: true,
      start_date: true,
      end_date: true,
      original_end_date: true,
      end_reason: true,
      content_quota: true,
      fixed_rate: true,
    },
  },
} satisfies Prisma.creatorsSelect;

/** The content columns an invoice is calculated from, with the contract they belong to. */
export const CONTENT_SELECT = {
  id: true,
  contract_id: true,
  name: true,
  type: true,
  status: true,
  deadline: true,
  video_submitted_at: true,
  // Every link is judged on its own platform's numbers (28.1).
  content_links: {
    orderBy: LINKS_AS_HANDED_IN,
    select: {
      platform: true,
      views: true,
      likes: true,
      comments: true,
      shares: true,
      data_state: true,
      last_synced_at: true,
      manual_at: true,
    },
  },
  // Whether each link's account is connected, for the state the link reads as.
  contracts: {
    select: { creators: { select: { social_accounts: CONNECTION_SELECT } } },
  },
} satisfies Prisma.contentsSelect;

type SelectedCreatorRow = Prisma.creatorsGetPayload<{
  select: typeof INVOICE_SELECT;
}>;

type SelectedContractRow = SelectedCreatorRow['contracts'][number];

/**
 * A contract as an invoice reads it. Only the lists read the early end (PBI-37), to show it; a
 * write such as Finalize calculates without it, so its row may leave the column out.
 */
export type InvoiceContractRow = Omit<
  SelectedContractRow,
  'original_end_date' | 'end_reason'
> &
  Partial<Pick<SelectedContractRow, 'original_end_date' | 'end_reason'>>;

export type InvoiceCreatorRow = Omit<SelectedCreatorRow, 'contracts'> & {
  contracts: InvoiceContractRow[];
};

export type InvoiceContentRow = Prisma.contentsGetPayload<{
  select: typeof CONTENT_SELECT;
}>;

/** Postgres date columns arrive as midnight UTC; the first ten ISO characters are the day. */
function calendarDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function creatorName(
  row: Pick<InvoiceCreatorRow, 'first_name' | 'middle_name' | 'last_name'>,
): string {
  return [row.first_name, row.middle_name, row.last_name]
    .filter(Boolean)
    .join(' ');
}

type InvoiceLinkRow = InvoiceContentRow['content_links'][number];

/**
 * A link whose platform is known, with its numbers, who measured them and the state it reads as
 * on the Performa page. A link kept from before platforms were recorded has none, so no
 * platform's tiers can judge it and it is left out.
 */
function toInvoiceLink(
  row: InvoiceLinkRow,
  accounts: readonly AccountConnection[],
): InvoiceLink | [] {
  if (row.platform === null) return [];
  return {
    platform: row.platform,
    views: row.views,
    likes: row.likes,
    comments: row.comments,
    shares: row.shares,
    state: effectiveState(row.data_state, isConnected(accounts, row.platform)),
    source: sourceOf(row),
    lastSyncedAt: row.last_synced_at,
    manualAt: row.manual_at,
  };
}

export function toInvoiceContent(row: InvoiceContentRow): InvoiceContent {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    status: row.status,
    deadline: row.deadline,
    videoSubmittedAt: row.video_submitted_at,
    links: row.content_links.flatMap((link) =>
      toInvoiceLink(link, row.contracts.creators.social_accounts),
    ),
  };
}

export function toInvoiceContract(row: InvoiceContractRow): InvoiceContract {
  return {
    id: row.id,
    startDate: row.start_date,
    endDate: row.end_date,
    fixedRate: row.fixed_rate.toNumber(),
    contentQuota: row.content_quota,
  };
}

/** A contract as the Creator Database's contract helpers read it; they need no content here. */
function period(contract: InvoiceContractRow): MetricsContract {
  return {
    id: contract.id,
    startDate: contract.start_date,
    endDate: contract.end_date,
    contents: [],
  };
}

/**
 * Where a contract stands today, as the table's contract column, its filter and the needs-action
 * order read it. An early end counts: it moved end_date to the last day (PBI-37), the same last
 * day finalizing waits for.
 */
export function invoiceContractStatus(
  contract: InvoiceContractRow,
  today: Date,
): InvoiceContractStatus {
  // A contract exists, so contractStatus never answers 'none' here.
  return contractStatus(period(contract), today) as InvoiceContractStatus;
}

/**
 * The contract the table describes: the one running today, else the most recently finished,
 * else the earliest upcoming. Null for a creator with no contract at all.
 */
export function pickContract(
  row: InvoiceCreatorRow,
  today: Date,
): InvoiceContractRow | null {
  const picked = currentContract(row.contracts.map(period), today);
  return row.contracts.find((contract) => contract.id === picked?.id) ?? null;
}

/**
 * The contracts a creator's invoices are listed for: the one the table describes first, then
 * every earlier one that has ended. A renewed creator still has the earlier invoice to finalize
 * and pay; the service drops it again once it is paid, and orders every row (invoice-sort).
 */
export function listedContracts(
  row: InvoiceCreatorRow,
  today: Date,
): InvoiceContractRow[] {
  const current = pickContract(row, today);
  if (!current) return [];

  const ended = row.contracts.filter(
    (contract) =>
      contract.id !== current.id &&
      invoiceContractStatus(contract, today) === 'expired',
  );

  return [current, ...ended];
}

/** Which of the creator's contracts this is, counted from 1 in the order they started. */
export function periodNumber(
  row: InvoiceCreatorRow,
  contractRow: InvoiceContractRow,
): number {
  return (
    1 +
    row.contracts.filter((other) => other.start_date < contractRow.start_date)
      .length
  );
}

/** An adjustment's columns as the API answers them, for the reads and for finalizing. */
export const INVOICE_ADJUSTMENT_SELECT = {
  id: true,
  amount: true,
  reason: true,
  actor_user_id: true,
  created_at: true,
} satisfies Prisma.invoice_adjustmentsSelect;

export function adjustmentDto(row: {
  id: string;
  amount: Prisma.Decimal;
  reason: string;
  actor_user_id: string;
  created_at: Date;
}): InvoiceAdjustmentDto {
  return {
    id: row.id,
    amount: row.amount.toNumber(),
    reason: row.reason,
    actorId: row.actor_user_id,
    createdAt: row.created_at.toISOString(),
  };
}

/** An adjustment's columns with the account that recorded it, for live reads. */
export const INVOICE_ADJUSTMENT_READ_SELECT = {
  ...INVOICE_ADJUSTMENT_SELECT,
  users: { select: ADMIN_ACCOUNT_SELECT },
} satisfies Prisma.invoice_adjustmentsSelect;

/** An adjustment as a read answers it, naming who recorded it; never what a snapshot stores. */
export function namedAdjustmentDto(
  row: Parameters<typeof adjustmentDto>[0] & { users: AdminAccount },
): InvoiceAdjustmentDto {
  return { ...adjustmentDto(row), actorName: adminName(row.users) };
}

/** What the manual adjustments add up to, as a decimal so amounts never drift. */
export function sumAdjustments(
  adjustments: readonly InvoiceAdjustmentDto[],
): Prisma.Decimal {
  return adjustments.reduce(
    (sum, adjustment) => sum.plus(adjustment.amount),
    new Prisma.Decimal(0),
  );
}

/** The parts of a frozen snapshot an adjustment moves. */
export interface AdjustableSnapshot {
  adjustments: InvoiceAdjustmentDto[];
  rawTotal: number;
}

/**
 * The calculated total plus the adjustments' decimal sum, floored at zero. Numbers are
 * returned only for the DTO and snapshot.
 */
export function adjustedTotals(
  calculatedRawTotal: number,
  adjustmentTotal: Prisma.Decimal,
): { rawTotal: number; total: number; floored: boolean } {
  const raw = new Prisma.Decimal(calculatedRawTotal).plus(adjustmentTotal);

  const floored = raw.lessThan(0);

  return {
    rawTotal: raw.toNumber(),
    total: floored ? 0 : raw.toNumber(),
    floored,
  };
}

/**
 * A frozen snapshot whose adjustment list `change` rewrote: the list and the totals move, nothing
 * else. What the adjustments added is taken out first, so the calculated part, line corrections
 * included, stays exactly what it was.
 */
function withAdjustments<T extends AdjustableSnapshot>(
  snapshot: T,
  change: (list: readonly InvoiceAdjustmentDto[]) => InvoiceAdjustmentDto[],
): T {
  const calculated = new Prisma.Decimal(snapshot.rawTotal).minus(
    sumAdjustments(snapshot.adjustments),
  );
  const adjustments = change(snapshot.adjustments);
  return {
    ...snapshot,
    adjustments,
    ...adjustedTotals(calculated.toNumber(), sumAdjustments(adjustments)),
  };
}

/** A frozen snapshot with one more adjustment. */
export function withAdjustment<T extends AdjustableSnapshot>(
  snapshot: T,
  adjustment: InvoiceAdjustmentDto,
): T {
  return withAdjustments(snapshot, (list) => [...list, adjustment]);
}

/** A frozen snapshot with one adjustment edited where it stands (PBI-32, 32.2). */
export function withReplacedAdjustment<T extends AdjustableSnapshot>(
  snapshot: T,
  adjustment: InvoiceAdjustmentDto,
): T {
  return withAdjustments(snapshot, (list) =>
    list.map((kept) => (kept.id === adjustment.id ? adjustment : kept)),
  );
}

/** A frozen snapshot with one adjustment deleted (PBI-32, 32.2). */
export function withoutAdjustment<T extends AdjustableSnapshot>(
  snapshot: T,
  adjustmentId: string,
): T {
  return withAdjustments(snapshot, (list) =>
    list.filter((kept) => kept.id !== adjustmentId),
  );
}

const SNAPSHOT_COMPONENTS = [
  'fixedRate',
  'additionalContent',
  'performanceBonus',
  'penalty',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isComponent(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.amount === null || typeof value.amount === 'number') &&
    typeof value.status === 'string' &&
    Array.isArray(value.lines)
  );
}

function isSnapshot(value: unknown): value is InvoiceSnapshotDto {
  return (
    isRecord(value) &&
    SNAPSHOT_COMPONENTS.every((key) => isComponent(value[key])) &&
    Array.isArray(value.adjustments) &&
    typeof value.rawTotal === 'number' &&
    typeof value.total === 'number' &&
    typeof value.floored === 'boolean' &&
    typeof value.finalizedAt === 'string' &&
    (value.formula === undefined ||
      value.formula === null ||
      isRecord(value.formula))
  );
}

/**
 * The snapshot saved in invoices.snapshot, or null when there is none or it does not hold the
 * whole final breakdown and totals; the invoice is then calculated live, as before finalizing.
 */
export function savedSnapshot(
  value: Prisma.JsonValue | null,
): InvoiceSnapshotDto | null {
  if (!isSnapshot(value)) return null;
  const snapshot: InvoiceSnapshotDto = value;
  // Tolerant Reader: the frozen links came later (PBI-28) and are optional. A list that is not
  // what Finalize writes is left out, never the snapshot: dropping that would recalculate a
  // finalized invoice live (OWASP A08).
  const links: unknown = snapshot.performanceLinks;
  if (links === undefined) return snapshot;
  if (Array.isArray(links) && links.every(isFrozenLink)) return snapshot;
  const { performanceLinks: _, ...frozen } = snapshot;
  return frozen;
}

/** What the invoices table holds for an invoice besides where it stands in the pipeline. */
export interface SavedInvoice {
  adjustments: InvoiceAdjustmentDto[];
  /**
   * What every adjustment adds up to, when the database summed them and `adjustments` does not
   * list them all; summed from `adjustments` when absent or null (a sum over no rows).
   */
  adjustmentTotal?: Prisma.Decimal | null;
  snapshot: InvoiceSnapshotDto | null;
}

/** A listed invoice before the InvoiceStatusSource says where it stands. */
export type InvoiceItem = Omit<InvoiceListItem, 'invoiceStatus'>;

/** The invoice of contractRow, using either its live calculation or its persisted snapshot. */
export function toInvoiceItem(
  row: InvoiceCreatorRow,
  contractRow: InvoiceContractRow,
  contents: readonly InvoiceContentRow[],
  formula: RateFormula | null,
  today: Date,
  saved?: SavedInvoice,
): InvoiceItem {
  // An invoice nobody has adjusted or finalized has no saved row yet.
  const lifecycle = saved ?? { adjustments: [], snapshot: null };
  const snapshot = lifecycle.snapshot;

  const contract = toInvoiceContract(contractRow);
  const breakdown = snapshot
    ? null
    : calculateInvoice({
        contract,
        contents: contents.map(toInvoiceContent),
        formula,
        today,
      });

  const totals =
    snapshot ??
    adjustedTotals(
      breakdown!.rawTotal,
      lifecycle.adjustmentTotal ?? sumAdjustments(lifecycle.adjustments),
    );

  return {
    creatorId: row.id,
    creatorName: creatorName(row),
    adjustments: lifecycle.adjustments,
    snapshot,
    contract: {
      id: contractRow.id,
      status: invoiceContractStatus(contractRow, today),
      startDate: calendarDay(contractRow.start_date),
      endDate: calendarDay(contractRow.end_date),
      lastDay: contractLastDay(contract),
      period: periodNumber(row, contractRow),
      ...(contractRow.original_end_date && {
        endedEarly: true,
        originalEndDate: calendarDay(contractRow.original_end_date),
      }),
      ...(contractRow.original_end_date &&
        contractRow.end_reason && { endReason: contractRow.end_reason }),
    },
    components: snapshot
      ? {
          fixedRate: snapshot.fixedRate,
          additionalContent: snapshot.additionalContent,
          performanceBonus: snapshot.performanceBonus,
          penalty: snapshot.penalty,
        }
      : breakdown!.components,
    rawTotal: totals.rawTotal,
    total: totals.total,
    floored: totals.floored,
  };
}
