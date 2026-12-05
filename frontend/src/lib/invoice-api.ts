// The translation between Rate & Invoicing and the endpoints that answer it (subtask 8.3):
// GET /invoices for the table and GET /invoices/:creatorId for the breakdown popups. The page's
// state goes out as the query the API reads, and the API's answers come back as the rows the
// table renders and the breakdown the popups read. Everything that knows the API's shape lives
// here (Adapter), so either side can change without the other moving.

import type {
  BonusMetric,
  BonusPlatform,
  BonusTierRule,
  InvoiceBreakdown,
  LineCorrection,
  PerformanceBonusLine,
} from "./invoice-breakdown";
import {
  INVOICE_PAGE_SIZE,
  type ContractStatus,
  type InvoiceList,
  type InvoiceSummary,
  type InvoiceParams,
  type InvoiceRow,
  type InvoiceStatus,
  type PendingBonus,
} from "./invoice";
import { periodRange } from "./deadline-period";
import { DATA_STATE_LABELS, type DataState } from "./link-performance";
import { readActorName } from "./admin-actor";
import type { AdjustmentLine } from "./invoice-adjustment";
import { readAdjustmentChanges } from "./adjustment-change";
import { readRateChanges } from "./rate-change";
import { readLineChanges, type LineChange } from "./line-change";
import { paymentOf, type RawInvoicePayment } from "./invoice-payment-api";
import { readEarlyEnd } from "./early-end-display";

/** One content item's share of a component, with what its amount was worked out from. */
export interface RawInvoiceLine {
  contentId: string;
  contentName: string;
  amount: number;
  basis: Record<string, number | string>;
  /** Sent by 32.1 on a corrected penalty or bonus line; read only through readLineCorrection. */
  correction?: unknown;
  /** Every correction and revert of the line, oldest first; read only through readLineChanges. */
  corrections?: unknown;
}

/** One part of an invoice; the amount is null while it waits for data or for a formula. */
export interface RawInvoiceComponent {
  amount: number | null;
  status: "calculated" | "waiting_for_data";
  lines: RawInvoiceLine[];
}

/** One manual adjustment, as POST answers it and GET lists it. */
export interface RawAdjustment {
  id: string;
  amount: number;
  reason: string;
  actorId: string;
  /** The Admin who recorded it (PBI-23, 23.10), on live reads; read through readActorName. */
  actorName?: unknown;
  /** ISO instant. */
  createdAt: string;
}

/** One creator's running invoice, as GET /invoices answers it. */
export interface RawInvoiceRow extends RawInvoicePayment {
  creatorId: string;
  creatorName: string;
  contract: {
    id: string;
    status: ContractStatus;
    /** YYYY-MM-DD */
    startDate: string;
    /** YYYY-MM-DD */
    endDate: string;
    /** The last day the contract counts: endDate, or the day access was revoked if earlier. */
    lastDay: string;
    /** Which of the creator's contracts this is, from 1 in the order they started. */
    period: number;
    /** Only on a contract ended early (PBI-37). */
    endedEarly?: boolean;
    /** YYYY-MM-DD, the end it had before the early end; only with endedEarly (SCRUM-334). */
    originalEndDate?: unknown;
    /** Why it was ended early; the admin's answer alone carries it (SCRUM-334). */
    endReason?: unknown;
  };
  components: {
    fixedRate: RawInvoiceComponent;
    additionalContent: RawInvoiceComponent;
    performanceBonus: RawInvoiceComponent;
    penalty: RawInvoiceComponent;
  };
  /** What the components add up to, which may be below zero. */
  rawTotal: number;
  /** The amount owed, never below zero. */
  total: number;
  floored: boolean;
  invoiceStatus: InvoiceStatus;
  /** The manual adjustments recorded against this invoice, oldest first. */
  adjustments: RawAdjustment[];
  /** The frozen breakdown of a finalized invoice; null while it still runs. */
  snapshot: {
    finalizedAt: string;
    /** The total at Finalize (PBI-23, AC 25); absent from an older snapshot. Read by frozenTotal. */
    finalizedTotal?: unknown;
  } | null;
}

export interface RawInvoiceList {
  items: RawInvoiceRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  summary: InvoiceSummary;
}

/** The rate formula as the backend stores it (8.1). */
export interface RawRateFormula {
  latePenaltyPerDay: number;
  maxPenaltyDays: number;
  specificBonus: number;
  performanceBonus: Partial<
    Record<BonusPlatform, { metric: BonusMetric; tiers: { threshold: number; bonus: number }[] }>
  >;
}

/**
 * The correction a penalty or bonus line stands under (PBI-32, 32.1), keeping only what the
 * Rincian says: the frozen amount, the reason and when. Who made it stays out; a broken one is
 * read as none, so it costs its label and not the page.
 */
function readLineCorrection(raw: unknown): { correction?: LineCorrection } {
  const { systemAmount, reason, correctedAt } = (raw ?? {}) as Record<string, unknown>;
  if (
    typeof systemAmount !== "number" ||
    typeof reason !== "string" ||
    typeof correctedAt !== "string" ||
    Number.isNaN(Date.parse(correctedAt))
  ) {
    return {};
  }
  return { correction: { systemAmount, reason, correctedAt } };
}

/** One creator's invoice as GET /invoices/:creatorId answers it, for the breakdown popups. */
export interface RawInvoiceDetail extends RawInvoiceRow {
  /** The Admin who finalized it (PBI-23, 23.10); null when not finalized or not recorded. */
  finalizedBy?: string | null;
  /** 1 for the first contract, counting up with every renewal. */
  periodNumber: number;
  /** Null while no admin has saved a formula. */
  formula: RawRateFormula | null;
  /** Sent by 16.1; read only through readRateChanges. */
  rateChanges?: unknown;
  /** Sent by 32.2; read only through readAdjustmentChanges. */
  adjustmentChanges?: unknown;
}

/** The page's state as the query GET /invoices reads: the filters that are applied, the page and its size. */
export function toInvoiceListQuery(state: InvoiceParams, today: string): URLSearchParams {
  const query = new URLSearchParams();
  if (state.q) query.set("q", state.q);
  if (state.contract !== "all") query.set("contract", state.contract);
  if (state.status !== "all") query.set("status", state.status);

  // The contract-end period, as the two days it stands for (contractEndFrom/To).
  const [from, to] = periodRange(state, today);
  if (from) query.set("contractEndFrom", from);
  if (to) query.set("contractEndTo", to);
  if (state.sort !== "action" || state.order !== "asc") {
    query.set("sort", state.sort);
    query.set("order", state.order);
  }
  query.set("page", String(state.page));
  query.set("pageSize", String(INVOICE_PAGE_SIZE));
  return query;
}

function isWaiting(component: RawInvoiceComponent): boolean {
  return component.status === "waiting_for_data";
}

/**
 * What freezing a bonus still waiting for data would hold: the lines measured so far, added to a
 * total that counted the bonus as nothing yet, then held at zero, as the backend settles it.
 */
function pendingBonus(bonus: RawInvoiceComponent, rawTotal: number): PendingBonus {
  const amount = bonus.lines.reduce((sum, line) => sum + line.amount, 0);
  const frozen = rawTotal + amount;
  return { amount, totalAmount: Math.max(0, frozen), floored: frozen < 0 };
}

/** One adjustment for the page, for the Admin and the creator alike: named, never by the Admin's id. */
export function toAdjustmentLine(raw: Omit<RawAdjustment, "actorId">): AdjustmentLine {
  const actorName = readActorName(raw.actorName);
  return {
    id: raw.id,
    amount: raw.amount,
    reason: raw.reason,
    createdAt: raw.createdAt,
    ...(actorName && { actorName }),
  };
}

/**
 * The early end of the row's contract, only where the API says there was one (SCRUM-334). A
 * broken original end reads as none, so it costs the note and not the row (OWASP A10).
 */
function earlyEndOf(contract: RawInvoiceRow["contract"]): Pick<InvoiceRow, "earlyEnd"> {
  if (contract.endedEarly !== true) return {};
  const earlyEnd = readEarlyEnd({ originalEndDate: contract.originalEndDate, reason: contract.endReason });
  return earlyEnd ? { earlyEnd } : {};
}

function toInvoiceRow(raw: RawInvoiceRow): InvoiceRow {
  const { fixedRate, additionalContent, performanceBonus, penalty } = raw.components;

  return {
    creatorId: raw.creatorId,
    creatorName: raw.creatorName,
    contractId: raw.contract.id,
    periodNumber: raw.contract.period,
    contractStatus: raw.contract.status,
    // An early end counts: freezing waits for the day the contract stopped, not its end date.
    contractEnd: raw.contract.lastDay,
    // A fee or penalty waiting for a formula has charged nothing yet.
    fixedAmount: fixedRate.amount ?? 0,
    extraAmount: additionalContent.amount ?? 0,
    // The bonus alone stays null while it waits: the table says "Menunggu data", not a zero.
    bonusAmount: performanceBonus.amount,
    penaltyAmount: penalty.amount ?? 0,
    totalAmount: raw.total,
    floored: raw.floored,
    // A fee or penalty without a formula cannot be frozen; the server refuses and so does the form.
    dataWaiting: [fixedRate, additionalContent, penalty].some(isWaiting),
    pendingBonus: isWaiting(performanceBonus) ? pendingBonus(performanceBonus, raw.rawTotal) : null,
    invoiceStatus: raw.invoiceStatus,
    // An answer that predates the field simply lists none.
    adjustments: (raw.adjustments ?? []).map(toAdjustmentLine),
    frozenAt: raw.snapshot?.finalizedAt ?? null,
    ...paymentOf(raw),
    ...earlyEndOf(raw.contract),
  };
}

/**
 * The API's answer under the page's names. An empty list is still one page: the pagination
 * stays on show and needs a page to name.
 */
export function toInvoiceList(raw: RawInvoiceList): InvoiceList {
  const totalPages = Math.max(1, raw.totalPages);

  return {
    rows: raw.items.map(toInvoiceRow),
    page: Math.min(raw.page, totalPages),
    total: raw.total,
    totalPages,
    summary: raw.summary,
  };
}

/** A number the backend put in a line's basis, or zero for one that is missing or not a number. */
function basisNumber(line: RawInvoiceLine | undefined, key: string): number {
  const value = line?.basis[key];
  return typeof value === "number" ? value : 0;
}

function basisText(line: RawInvoiceLine, key: string): string {
  return String(line.basis[key]);
}

/**
 * Where a bonus line's number came from (PBI-28 AC 6), as 28.1 and 28.2 put it in the basis.
 * Only known values pass: an unknown source or a sync time that is not a readable moment is
 * shown as nothing, never as text the backend did not mean.
 */
function lineSource(
  line: RawInvoiceLine,
): Pick<PerformanceBonusLine, "source" | "lastSyncedAt" | "manualAt" | "noData" | "waiting" | "state"> {
  const { source, lastSyncedAt, manualAt, state } = line.basis;
  return {
    source: source === "synced" || source === "manual" ? source : null,
    lastSyncedAt: readableMoment(lastSyncedAt),
    manualAt: readableMoment(manualAt),
    noData: line.basis.status === "no_data",
    waiting: line.basis.status === "waiting",
    state: isDataState(state) ? state : null,
  };
}

function isDataState(value: unknown): value is DataState {
  return typeof value === "string" && Object.hasOwn(DATA_STATE_LABELS, value);
}

/** An ISO moment the page can show, or null for anything else: never a broken date on screen. */
function readableMoment(value: unknown): string | null {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}

function tierRules(formula: RawRateFormula | null): BonusTierRule[] {
  if (!formula) return [];

  return (Object.keys(formula.performanceBonus) as BonusPlatform[]).map((platform) => {
    const rule = formula.performanceBonus[platform]!;
    return {
      platform,
      metric: rule.metric,
      steps: rule.tiers.map(({ threshold, bonus }) => ({ min: threshold, bonus })),
    };
  });
}

/** The lines' history, only when there is any: an invoice nobody corrected reads as before. */
function withLineChanges(lineChanges: LineChange[]): { lineChanges?: LineChange[] } {
  return lineChanges.length > 0 ? { lineChanges } : {};
}

/** The total Finalize froze, or undefined for anything that cannot be an amount owed. */
function frozenTotal(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * One creator's invoice as the breakdown popups read it. The amounts are the backend's: this
 * only renames, so a popup's total always matches the table cell that opened it.
 */
export function toInvoiceBreakdown(raw: RawInvoiceDetail): InvoiceBreakdown {
  const { fixedRate, additionalContent, performanceBonus, penalty } = raw.components;
  // The fixed rate pays the contract period, so its one line names the contract, not a content.
  const [period] = fixedRate.lines;
  const cap = raw.formula?.maxPenaltyDays ?? 0;
  const finalizedBy = readActorName(raw.finalizedBy);
  const finalizedTotal = frozenTotal(raw.snapshot?.finalizedTotal);

  return {
    ...(finalizedBy && { finalizedBy }),
    // A frozen Rp0 is a real total, so this asks for undefined rather than for a truthy value.
    ...(finalizedTotal !== undefined && { finalizedTotal }),
    creatorName: raw.creatorName,
    rateChanges: readRateChanges(raw.rateChanges),
    adjustmentChanges: readAdjustmentChanges(raw.adjustmentChanges),
    ...withLineChanges([...readLineChanges("penalty", penalty.lines), ...readLineChanges("bonus", performanceBonus.lines)]),
    fixed: {
      period: {
        number: raw.periodNumber,
        start: raw.contract.startDate,
        end: raw.contract.endDate,
        quotaDone: basisNumber(period, "delivered"),
        quotaTotal: basisNumber(period, "quota"),
      },
      total: fixedRate.amount ?? 0,
      notStarted: raw.contract.status === "upcoming",
    },
    extra: {
      lines: additionalContent.lines.map((line) => ({
        contentId: line.contentId,
        name: line.contentName,
        rate: basisNumber(line, "fee"),
        amount: line.amount,
        // A Specific item handed in late earns nothing; the backend still lists it, at Rp0.
        late: line.basis.late === "yes",
      })),
      total: additionalContent.amount ?? 0,
    },
    bonus: {
      lines: performanceBonus.lines.map((line) => ({
        kind: "performance" as const,
        contentId: line.contentId,
        name: line.contentName,
        platform: basisText(line, "platform") as BonusPlatform,
        metric: basisText(line, "metric") as BonusMetric,
        value: basisNumber(line, "value"),
        tier: basisNumber(line, "tier"),
        amount: line.amount,
        ...lineSource(line),
        ...readLineCorrection(line.correction),
      })),
      total: performanceBonus.amount ?? 0,
      performance: performanceBonus.status === "waiting_for_data" ? "waiting" : "ready",
      // Once per invoice, for the admin's Rincian and the creator's alike (PBI-28 28.4).
      lockedOn: readableMoment(raw.snapshot?.finalizedAt),
      rules: { tiers: tierRules(raw.formula), specificBonus: raw.formula?.specificBonus ?? 0 },
    },
    penalty: {
      lines: penalty.lines.map((line) => {
        const daysLate = basisNumber(line, "daysLate");
        return {
          contentId: line.contentId,
          name: line.contentName,
          daysLate,
          chargedDays: basisNumber(line, "chargedDays"),
          ratePerDay: basisNumber(line, "perDay"),
          amount: line.amount,
          // The days still count while the content is out, the cap is not reached and the
          // contract is running; past its end the backend stops counting.
          ongoing:
            line.basis.handedIn === "no" && daysLate < cap && raw.contract.status === "active",
          ...readLineCorrection(line.correction),
        };
      }),
      total: penalty.amount ?? 0,
    },
  };
}
