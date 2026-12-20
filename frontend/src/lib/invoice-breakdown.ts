// The per-column breakdown popups of Rate & Invoicing (PBI-8, subtask 8.5): what each of the
// four money columns is made of, as the prototype's popups show it. This module holds the
// breakdown in the page's own names and turns one column of it into the lines its popup shows.
// It formats and words; it never recalculates, because the invoice's numbers are the server's.
//
// Pure module: no React and no next/headers, so the table, the popup and tests all share it.

import { formatDate, formatDeduction, formatJakartaDay, formatRupiah, formatTimestamp } from "./format";
import { DATA_STATE_LABELS, type DataState } from "./link-performance";
import type { AdjustmentChange } from "./adjustment-change";
import type { LineTarget } from "./line-correction";
import type { LineChange } from "./line-change";
import type { RateChange } from "./rate-change";

/** The columns that open a popup, in the table's order. */
export const BREAKDOWN_KINDS = ["fixed", "extra", "bonus", "penalty"] as const;

export type BreakdownKind = (typeof BREAKDOWN_KINDS)[number];

/** One extra content, counted at its own rate. */
export interface RatedLine {
  /** Null when the line cannot be traced to a content, which leaves its name as plain text. */
  contentId: string | null;
  name: string;
  rate: number;
  amount: number;
  /** Handed in after its deadline: listed so the missing fee is traced, at Rp0. */
  late?: boolean;
}

/**
 * The contract period the fixed rate pays for. The fixed rate is the contract's value for the
 * period, paid in full rather than per content; the quota says how far the period has come.
 */
export interface FixedPeriod {
  /** 1 for the first contract, counting up with every renewal. */
  number: number;
  /** Plain calendar days, "YYYY-MM-DD"; null when not known. */
  start: string | null;
  end: string | null;
  quotaDone: number;
  quotaTotal: number;
}

export type BonusPlatform = "instagram" | "tiktok";
export type BonusMetric = "views" | "likes" | "comments" | "shares";

/** The flat bonus of a Specific content handed in on time. */
export interface SpecificBonusLine {
  kind: "specific";
  contentId: string | null;
  name: string;
  amount: number;
}

/**
 * A penalty or bonus line an admin corrected after Finalize (PBI-32): what Finalize froze and why
 * it changed. Absent on a line at its system amount.
 */
export interface LineCorrection {
  /** What Finalize froze; the line's amount is the corrected one. */
  systemAmount: number;
  reason: string;
  /** ISO instant. */
  correctedAt: string;
}

/** The highest performance tier a content reached on one platform. */
export interface PerformanceBonusLine {
  kind: "performance";
  contentId: string | null;
  name: string;
  platform: BonusPlatform;
  metric: BonusMetric;
  /** What the content reached. */
  value: number;
  /** Which tier it earned, 1 for the lowest. */
  tier: number;
  amount: number;
  /** Where the number came from (PBI-28 AC 6); null on a line from before links carried one. */
  source?: "synced" | "manual" | null;
  /** When a sync last read the number, ISO; null when never, or when an admin typed it in. */
  lastSyncedAt?: string | null;
  /** A link frozen without data at Finalize (28.2): Rp0, with no value or tier to show. */
  noData?: boolean;
  /** A link 28.1 judged but has no number for yet (AC 5): "Menunggu data", not a zero. */
  waiting?: boolean;
  /** The link's data state (PBI-27), which says why a number is missing; null when unknown. */
  state?: DataState | null;
  /** When an admin typed the numbers in, ISO; null when never. */
  manualAt?: string | null;
  /** Set while an admin's correction stands (PBI-32). */
  correction?: LineCorrection;
}

export type BonusLine = SpecificBonusLine | PerformanceBonusLine;

/** One platform's tiers as the rate formula (8.1) sets them, in any order. */
export interface BonusTierRule {
  platform: BonusPlatform;
  metric: BonusMetric;
  steps: { min: number; bonus: number }[];
}

/** The rules the bonus popup states above its lines, so an admin can check a bonus by hand. */
export interface BonusRules {
  tiers: BonusTierRule[];
  /** Paid per Specific content handed in on time; 0 when not set. */
  specificBonus: number;
}

export interface PenaltyLine {
  contentId: string | null;
  name: string;
  daysLate: number;
  /** The days charged: no more than the cap per content, so at most daysLate. */
  chargedDays: number;
  ratePerDay: number;
  /** A positive amount; the popup writes it as taken away. */
  amount: number;
  /** True while the days still count: the content is not in and the cap is not reached. */
  ongoing: boolean;
  /** Set while an admin's correction stands (PBI-32). */
  correction?: LineCorrection;
}

/** One creator's running invoice, column by column, as the popups read it. */
export interface InvoiceBreakdown {
  creatorName: string;
  /** Every change of the fixed rate while the invoice ran (PBI-16). */
  rateChanges?: RateChange[];
  /** Every edit and delete of an adjustment (PBI-32, 32.4). */
  adjustmentChanges?: AdjustmentChange[];
  /** Every correction and revert of a penalty or bonus line, for Aktivitas (PBI-32, AC 8). */
  lineChanges?: LineChange[];
  fixed: {
    period: FixedPeriod;
    total: number;
    /** True for a contract that has not started: nothing is billed yet. */
    notStarted: boolean;
  };
  extra: { lines: RatedLine[]; total: number };
  bonus: {
    lines: BonusLine[];
    total: number;
    /** "waiting" until performance data exists (PBI-19): the bonus is unknown, not zero. */
    performance: "waiting" | "ready";
    rules: BonusRules;
    /** When Finalize locked the bonus, ISO; null or absent while the invoice still runs (28.4). */
    lockedOn?: string | null;
  };
  penalty: { lines: PenaltyLine[]; total: number };
  /** The Admin who finalized it (PBI-23, 23.10); absent when the API names no one. */
  finalizedBy?: string;
  /** The total at Finalize (PBI-23, AC 25), unmoved by later adjustments; absent on older invoices. */
  finalizedTotal?: number;
}

export type BreakdownTone = "plain" | "danger";

export interface BreakdownPopupLine {
  /** Unique within the popup, for a list key. */
  key: string;
  contentId: string | null;
  name: string;
  /** How the amount came about, under the name. */
  detail: string;
  amount: string;
  tone: BreakdownTone;
  /** Why an admin corrected the line, and what Finalize froze; absent on an uncorrected line. */
  correction?: { reason: string; systemAmount: string };
  /** What Ubah Nominal needs (PBI-32, 32.3); absent on a line 32.1 cannot correct. */
  movable?: { target: LineTarget; amount: number; reason: string };
}

export interface BreakdownPopupView {
  title: string;
  /** Lines stated above the list, such as the bonus tiers; null when there are none. */
  info: string[] | null;
  lines: BreakdownPopupLine[];
  /** Null when there is nothing to total. */
  total: string | null;
  /** What to say in place of the lines when there are none. */
  empty: string;
  /** A remark under the lines, or null. */
  note: string | null;
}

/** What the popup needs of a line before it is given its key. */
type Described = Omit<BreakdownPopupLine, "key">;

interface ColumnView {
  info: string[] | null;
  lines: Described[];
  total: number;
  empty: string;
  note: string | null;
}

/** How a money cell is named to a screen reader, after the table's own column headings. */
export const BREAKDOWN_LABELS: Record<BreakdownKind, string> = {
  fixed: "Fixed Rate",
  extra: "Konten Tambahan",
  bonus: "Bonus",
  penalty: "Penalti",
};

/** The popups' titles, worded as the prototype's. */
export const BREAKDOWN_TITLES: Record<BreakdownKind, string> = {
  fixed: "Fixed Rate Kontrak",
  extra: "Fee Konten Tambahan",
  bonus: "Bonus Performa",
  penalty: "Penalti",
};

const PLATFORM_LABELS: Record<BonusPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
};

const METRIC_LABELS: Record<BonusMetric, string> = {
  views: "Views",
  likes: "Likes",
  comments: "Comments",
  shares: "Shares",
};

/** The performance bonus cannot be counted yet; saying so is not the same as saying zero. */
export const WAITING_FOR_DATA = "Menunggu data";

const COUNT_FORMAT = new Intl.NumberFormat("id-ID");

/** "1 Sep 2026 – 30 Nov 2026 · Kuota selesai 7/12": the dates only when the period has them. */
function periodDetail(period: FixedPeriod): string {
  const quota = `Kuota selesai ${period.quotaDone}/${period.quotaTotal}`;
  if (!period.start || !period.end) return quota;

  return `${formatDate(period.start)} – ${formatDate(period.end)} · ${quota}`;
}

function rated(line: RatedLine): Described {
  return {
    contentId: line.contentId,
    name: line.name,
    detail: line.late ? "Telat — tidak dibayar" : `1 konten × ${formatRupiah(line.rate)}`,
    amount: formatRupiah(line.amount),
    tone: "plain",
  };
}

/**
 * "Tersinkron 3 Nov 2026, 02.00 WIB" or "Diisi manual 2 Nov 2026" (PBI-28 AC 6, as the prototype
 * words it); nothing when unknown.
 */
function sourceDetail(line: PerformanceBonusLine): string[] {
  if (line.source === "manual") {
    return [line.manualAt ? `Diisi manual ${formatJakartaDay(line.manualAt)}` : "Diisi manual"];
  }
  if (line.source === "synced") {
    return [line.lastSyncedAt ? `Tersinkron ${formatTimestamp(line.lastSyncedAt)}` : "Tersinkron"];
  }
  return [];
}

function bonusDetail(line: BonusLine): string {
  if (line.kind === "specific") return "Bonus konten Specific tepat waktu";

  const platform = PLATFORM_LABELS[line.platform];
  // Why there is no number, as the prototype names it; the metric when the state is not known.
  const missing = line.state ? DATA_STATE_LABELS[line.state] : null;
  if (line.waiting) return `${platform} · ${missing ?? METRIC_LABELS[line.metric]}`;
  if (line.noData) {
    return missing
      ? `${platform} · Tidak ada data (${missing})`
      : `${platform} · ${METRIC_LABELS[line.metric]} · Tidak ada data`;
  }

  const reached = `${COUNT_FORMAT.format(line.value)} ${METRIC_LABELS[line.metric]}`;
  // A measured link below the first tier, as the prototype words it.
  const tier = line.tier > 0 ? `Tier ${line.tier}` : "Belum capai Tier 1";
  return [platform, reached, tier, ...sourceDetail(line)].join(" · ");
}

/** A corrected line's reason and frozen amount, for the Rincian to say; nothing on any other. */
function correctionOf(line: { correction?: LineCorrection }): Pick<Described, "correction"> {
  const { correction } = line;
  return correction ? { correction: { reason: correction.reason, systemAmount: formatRupiah(correction.systemAmount) } } : {};
}

/**
 * What Ubah Nominal needs of a line 32.1 can correct (PBI-32, 32.3): where to send it, the amount
 * to start from and the reason it stands under. 32.1 routes a line by its content, so one that
 * cannot be traced to a content has nothing to move.
 */
function movableOf(
  line: { contentId: string | null; amount: number; correction?: LineCorrection },
  targetOf: (contentId: string) => LineTarget,
): Pick<Described, "movable"> {
  if (line.contentId === null) return {};
  return {
    movable: { target: targetOf(line.contentId), amount: line.amount, reason: line.correction?.reason ?? "" },
  };
}

/** One bonus line, its detail ending with the invoice's lock wording ("" while it runs). */
function bonus(line: BonusLine, lock: string): Described {
  // A line that earned nothing (no data, or below Tier 1) reads "Rp0", never "+ Rp0"; one still
  // waiting for its number has no amount yet.
  const waiting = line.kind === "performance" && line.waiting;
  const amount = line.amount > 0 ? `+ ${formatRupiah(line.amount)}` : formatRupiah(line.amount);
  return {
    contentId: line.contentId,
    name: line.name,
    detail: bonusDetail(line) + lock,
    amount: waiting ? WAITING_FOR_DATA : amount,
    tone: "plain",
    ...(line.kind === "performance" && correctionOf(line)),
    ...(line.kind === "performance" &&
      movableOf(line, (contentId) => ({ component: "bonus", contentId, platform: line.platform }))),
  };
}

/**
 * " · Dikunci pada 3 Nov 2026" for a finalized invoice, in Jakarta's day (PBI-28 28.4): numbers
 * that come in after Finalize no longer change its bonus. Nothing while the invoice still runs.
 * Worded once per invoice, since every bonus line of it was locked at the same moment.
 */
function lockWording(lockedOn: string | null | undefined): string {
  return lockedOn ? ` · Dikunci pada ${formatJakartaDay(lockedOn)}` : "";
}

/** The rule, then each platform's tiers lowest first, then the Specific bonus when it is set. */
function tierInfo(rules: BonusRules): string[] {
  // In the labels' order, not the rules': a frozen invoice's rules come back from jsonb reordered.
  const order = Object.keys(PLATFORM_LABELS);
  const platforms = rules.tiers
    .filter((rule) => rule.steps.length > 0)
    .toSorted((a, b) => order.indexOf(a.platform) - order.indexOf(b.platform))
    .map((rule) => {
      const steps = [...rule.steps]
        .sort((a, b) => a.min - b.min)
        .map((step, index) => `Tier ${index + 1}: ≥${COUNT_FORMAT.format(step.min)} → ${formatRupiah(step.bonus)}`)
        .join(" · ");
      return `${PLATFORM_LABELS[rule.platform]} (${METRIC_LABELS[rule.metric]}) — ${steps}`;
    });
  const specific =
    rules.specificBonus > 0
      ? [`Specific — ${formatRupiah(rules.specificBonus)} per konten Specific yang selesai tepat waktu`]
      : [];

  return ["Per konten, dipakai tier tertinggi yang tercapai.", ...platforms, ...specific];
}

function penalty(line: PenaltyLine): Described {
  const charged = line.chargedDays < line.daysLate ? ` · dihitung ${line.chargedDays} hari` : "";
  const counted = `Telat ${line.daysLate} hari${charged} × ${formatRupiah(line.ratePerDay)}`;

  return {
    contentId: line.contentId,
    name: line.name,
    detail: line.ongoing ? `${counted} · berjalan` : counted,
    amount: formatDeduction(line.amount),
    tone: "danger",
    ...correctionOf(line),
    ...movableOf(line, (contentId) => ({ component: "penalty", contentId })),
  };
}

// One reader per column (Open/Closed Principle): a fifth column is a fifth entry here and a
// title above; the popup and the function below stay as they are.
const COLUMNS: Record<BreakdownKind, (breakdown: InvoiceBreakdown) => ColumnView> = {
  // One line for the contract period, never a list of contents: the fixed rate pays the period.
  fixed: ({ fixed }) => ({
    info: null,
    lines:
      fixed.total > 0
        ? [
            {
              contentId: null,
              name: `Kontrak Periode ${fixed.period.number}`,
              detail: periodDetail(fixed.period),
              amount: formatRupiah(fixed.total),
              tone: "plain",
            },
          ]
        : [],
    total: fixed.total,
    empty: fixed.notStarted ? "Kontrak belum dimulai." : "Fixed rate kontrak belum diisi.",
    note: null,
  }),
  extra: ({ extra }) => ({
    info: null,
    lines: extra.lines.map(rated),
    total: extra.total,
    empty: "Belum ada konten tambahan yang selesai.",
    note: null,
  }),
  bonus: ({ bonus: column }) => {
    const lock = lockWording(column.lockedOn);
    return {
      info: tierInfo(column.rules),
      lines: column.lines.map((line) => bonus(line, lock)),
      total: column.total,
      empty: "Belum ada konten yang mendapat bonus.",
      note: column.performance === "waiting" ? `Bonus performa: ${WAITING_FOR_DATA}` : null,
    };
  },
  penalty: ({ penalty: column }) => ({
    info: null,
    lines: column.lines.map(penalty),
    total: column.total,
    empty: "Tidak ada keterlambatan.",
    note: null,
  }),
};

/**
 * Keys the lines by their content, numbering a repeat: one content can earn two bonuses, and a
 * line without a content has only its name to go by.
 */
function keyed(lines: Described[]): BreakdownPopupLine[] {
  const seen = new Map<string, number>();

  return lines.map((line) => {
    const base = line.contentId ?? line.name;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);

    return { ...line, key: count === 0 ? base : `${base}-${count + 1}` };
  });
}

/**
 * One column of a creator's invoice as its popup shows it. The total is the invoice's own, so
 * the popup can never disagree with the table cell that opened it.
 */
export function breakdownPopup(kind: BreakdownKind, breakdown: InvoiceBreakdown): BreakdownPopupView {
  const column = COLUMNS[kind](breakdown);
  // A penalty is money taken away, and its total reads that way too.
  const total = kind === "penalty" ? formatDeduction(column.total) : formatRupiah(column.total);

  return {
    title: `${BREAKDOWN_TITLES[kind]} · ${breakdown.creatorName}`,
    info: column.info,
    lines: keyed(column.lines),
    total: column.lines.length === 0 ? null : total,
    empty: column.empty,
    note: column.note,
  };
}
