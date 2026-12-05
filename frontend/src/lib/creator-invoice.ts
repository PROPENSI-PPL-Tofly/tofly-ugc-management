// The creator's invoice page, Pembayaran (PBI-13, subtask 13.3): the creator's own invoices in
// the page's names, and the rules the page reads them by — what the total is called, how far the
// invoice has walked, and what the creator is asked to do next. Pure module: no React and no
// next/headers, so the server page, the client components and the tests all share it.
//
// The amounts and the breakdown are the backend's. Only the activity's Finalize line on a snapshot
// older than finalizedTotal adds them up; everything else shows what the admin froze as it came.

import { ADMIN_LABEL } from "./admin-actor";
import { adjustmentChangeEvents, type AdjustmentChange } from "./adjustment-change";
import type { AdjustmentLine } from "./invoice-adjustment";
import { INVOICE_STATUS_LABELS, type InvoiceStatus } from "./invoice";
import type { InvoiceBreakdown } from "./invoice-breakdown";
import { formatDate, formatRupiah, jakartaDay } from "./format";
import { rateChangeEvents, type RateChange } from "./rate-change";
import { lineChangeEvents } from "./line-change";
import type { Role } from "./session";

/** The page's own address. */
export const CREATOR_INVOICES_PATH = "/creator/payments";

/** The payment proof an admin uploaded (13.2). */
export interface PaymentProof {
  /**
   * Where the file opens, an https link; null when the backend sent one that is not, so the
   * page names the file without a link that could run or leak anything.
   */
  url: string | null;
  fileName: string;
  /** ISO instant. */
  uploadedAt: string;
  /** The Admin who sent it (PBI-23, 23.10); absent when the API names no one. */
  uploadedBy?: string;
}

/** One message in an invoice's thread, from the admin or the creator (13.2). */
export interface InvoiceComment {
  id: string;
  authorName: string;
  authorRole: Role;
  text: string;
  /** ISO instant. */
  createdAt: string;
}

/**
 * The steps past Berjalan, each dated when the invoice reached it. Cancelled is not a step: an
 * early end takes the invoice off the pipeline, and the API dates no such move (PBI-37).
 */
export type ReachedAt = Record<Exclude<InvoiceStatus, "accruing" | "cancelled">, string | null>;

/** One of the creator's invoices, one per contract. */
export interface CreatorInvoice {
  contractId: string;
  /** Which of the creator's contracts this is, from 1 in the order they started. */
  periodNumber: number;
  /** Plain calendar days, YYYY-MM-DD. */
  periodStart: string;
  periodEnd: string;
  /** True for a contract that has not started: nothing is billed yet. */
  notStarted: boolean;
  /** Only on a contract ended early (PBI-37): periodEnd is then its last day. */
  endedEarly?: true;
  /**
   * The end the contract had before it was ended early, "YYYY-MM-DD" (SCRUM-334). Never why: the
   * reason is the admin's alone (OWASP A01).
   */
  originalEndDate?: string;
  status: InvoiceStatus;
  fixedAmount: number;
  extraAmount: number;
  /** Null while the performance data is not in (PBI-19): unknown, never a zero. */
  bonusAmount: number | null;
  penaltyAmount: number;
  adjustments: AdjustmentLine[];
  /** What is owed, never below zero. */
  totalAmount: number;
  /** True when the penalty outweighed the pay and the total was held at zero. */
  floored: boolean;
  breakdown: InvoiceBreakdown;
  reachedAt: ReachedAt;
  proof: PaymentProof | null;
  /** Oldest first. */
  comments: InvoiceComment[];
  /** Every change of the fixed rate while the invoice ran (PBI-16). */
  rateChanges?: RateChange[];
  /** Every edit and delete of an adjustment (PBI-32, 32.4). */
  adjustmentChanges?: AdjustmentChange[];
  /**
   * Which version of the invoice is on screen (PBI-32, 32.4): sent back with the acknowledgement,
   * so a total an admin changed after it was opened is never acknowledged (AC 11).
   */
  version?: number;
}

/** A version the API would take: a whole number, zero or more. */
export function isInvoiceVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** A failed read of the creator's invoices, with the HTTP status that says why. */
export class CreatorInvoicesError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Loading your invoices failed with HTTP ${status}`);
    this.name = "CreatorInvoicesError";
    this.status = status;
  }
}

/**
 * Each status as the creator reads it: the admin table's words, except an invoice an early end
 * cancelled, which the creator reads as "Dibatalkan" rather than the internal "Cancelled" (PBI-37).
 */
export const CREATOR_INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  ...INVOICE_STATUS_LABELS,
  cancelled: "Dibatalkan",
};

/** Said of the total of an invoice an early end cancelled, for the admin and the creator alike. */
export const CANCELLED_TOTAL_LABEL = "Dibatalkan, tidak dibayar";

/** The total's name as the prototype gives it to a creator: an estimate until it is frozen. */
export function totalLabel(status: InvoiceStatus): string {
  if (status === "accruing") return "Estimasi Pendapatan";
  if (status === "cancelled") return CANCELLED_TOTAL_LABEL;
  return status === "paid" ? "Total Dibayarkan" : "Total Final";
}

/**
 * The total as the page writes it, in the summary and in the history alike: a total the penalty
 * used up is a real Rp0, held there by the backend.
 */
export function totalAmountLabel(invoice: Pick<CreatorInvoice, "totalAmount" | "floored">): string {
  return formatRupiah(invoice.floored ? 0 : invoice.totalAmount);
}

/** Until the creator acknowledges, an adjustment can still move the total; the page says so. */
export function totalNote(status: InvoiceStatus): string | null {
  return status === "accruing" || status === "finalized"
    ? "Bisa berubah sampai kamu acknowledge invoice."
    : null;
}

/** The pipeline in the order it walks, with the tracker's words for each step. */
const STEPS: readonly { status: Exclude<InvoiceStatus, "cancelled">; label: string }[] = [
  { status: "accruing", label: "Berjalan" },
  { status: "finalized", label: "Final" },
  { status: "creator_acked", label: "Di-ack Creator" },
  { status: "payment_uploaded", label: "Bukti Bayar" },
  { status: "paid", label: "Paid" },
];

export type StepState = "done" | "current" | "todo";

export interface InvoiceStep {
  status: InvoiceStatus;
  label: string;
  state: StepState;
  /** The day the step was reached, as the page writes it; null before then. */
  caption: string | null;
}

/**
 * The calendar day in Jakarta an instant fell on, written as the page writes days; null for no
 * instant or one that cannot be read.
 */
export function instantDay(instant: string | null): string | null {
  if (instant === null) return null;
  const moment = new Date(instant);
  return Number.isNaN(moment.getTime()) ? null : formatDate(jakartaDay(moment));
}

/**
 * The dated tracker under the total: every step the invoice has reached is done, its own
 * included, so a dated step is always a green one; the step after it is current, the one the
 * invoice waits on; a paid invoice has walked them all. A contract that has not started waits on
 * its first step, which says when it begins.
 */
export function invoiceSteps(invoice: CreatorInvoice): InvoiceStep[] {
  const reached = invoice.notStarted ? -1 : STEPS.findIndex((step) => step.status === invoice.status);

  return STEPS.map((step, index) => {
    let state: StepState = "todo";
    if (index <= reached) state = "done";
    // A cancelled invoice is off the pipeline, so it waits on no step.
    else if (index === reached + 1 && invoice.status !== "cancelled") state = "current";

    let caption: string | null;
    if (step.status === "accruing") {
      const start = formatDate(invoice.periodStart);
      caption = invoice.notStarted ? `mulai ${start}` : start;
    } else {
      caption = instantDay(invoice.reachedAt[step.status]);
    }

    return { status: step.status, label: step.label, state, caption };
  });
}

/** What the creator can do on the invoice: acknowledge it, or confirm the money arrived. */
export type CreatorInvoiceAction = "acknowledge" | "confirm";

export interface CreatorNextStep {
  hint: string | null;
  action: CreatorInvoiceAction | null;
}

const NEXT_STEPS: Record<InvoiceStatus, CreatorNextStep> = {
  // A running invoice is the admin's to finalize; the creator only watches it grow.
  accruing: { hint: null, action: null },
  finalized: { hint: "Cek rincian, lalu acknowledge.", action: "acknowledge" },
  creator_acked: { hint: "Menunggu bukti bayar dari Admin.", action: null },
  payment_uploaded: { hint: "Admin sudah mengirim bukti bayar.", action: "confirm" },
  paid: { hint: "Lunas", action: null },
  // Nothing is left to acknowledge or confirm on an invoice an early end cancelled.
  cancelled: { hint: CREATOR_INVOICE_STATUS_LABELS.cancelled, action: null },
};

/**
 * The creator's turn, as the prototype's banner words it. Acknowledge is offered only on a
 * finalized invoice and confirm only once the proof is in (13.3); the backend refuses either
 * anywhere else, so the page never offers a move that would only be refused.
 */
export function creatorNextStep(invoice: Pick<CreatorInvoice, "status" | "notStarted">): CreatorNextStep {
  if (invoice.notStarted) return { hint: "Kontrak belum dimulai.", action: null };
  return NEXT_STEPS[invoice.status];
}

/**
 * The newest contract that has started for the top of the page (the newest of all when none has),
 * and the rest for the history below it, latest first, so a renewal waiting to start never hides
 * the period being billed (PBI-30). Ordered here by period rather than trusted to the answer's order.
 */
export function currentAndHistory(invoices: readonly CreatorInvoice[]): {
  current: CreatorInvoice | null;
  history: CreatorInvoice[];
} {
  const sorted = [...invoices].sort((a, b) => b.periodNumber - a.periodNumber);
  const current = sorted.find((invoice) => !invoice.notStarted) ?? sorted[0] ?? null;
  return { current, history: sorted.filter((invoice) => invoice !== current) };
}

/** The longest comment a thread takes (13.2, proposed), counted as it is sent. */
export const COMMENT_MAX_LENGTH = 500;

/**
 * Why a comment cannot be sent, or null when it can: something to say, at most 500 characters
 * once the spaces around it are trimmed, as the backend counts it. The form and the server
 * action both ask this, so a client that skipped the form hears the same words (OWASP A05).
 */
export function validateComment(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === "") return "Komentar wajib diisi";
  if (trimmed.length > COMMENT_MAX_LENGTH) return `Komentar maksimal ${COMMENT_MAX_LENGTH} karakter`;
  return null;
}

/** One line of an invoice's Aktivitas & Komentar: a step it reached, or a comment. */
export type ActivityEntry =
  | { kind: "event"; id: string; text: string; at: string }
  | { kind: "comment"; id: string; author: string; text: string; at: string };

/** How a step reads: fixed words, or words around the Admin who acted and the total at that step. */
export type ActivityText = Record<keyof ReachedAt, string | ((admin: string, total: string) => string)>;

/** The two steps an Admin takes, in the prototype's words, for the creator and the Admin alike. */
export const ADMIN_STEP_TEXT = {
  finalized: (admin: string, total: string) => `${admin} memfinalisasi invoice · ${total}`,
  payment_uploaded: (admin: string) => `${admin} mengirim bukti bayar`,
};

/** Each step past Berjalan as the creator reads it in the activity. */
const EVENT_TEXT: ActivityText = {
  ...ADMIN_STEP_TEXT,
  creator_acked: "Kamu meng-acknowledge invoice",
  paid: "Kamu mengonfirmasi pembayaran diterima",
};

/** Who took a step: the finalizer, or the proof's sender. */
function actingAdmin(invoice: CreatorInvoice, step: keyof ReachedAt): string {
  const named = step === "finalized" ? invoice.breakdown.finalizedBy : invoice.proof?.uploadedBy;
  return named ?? ADMIN_LABEL;
}

/**
 * The total the Finalize line shows: the one the backend froze. A snapshot from before it was kept
 * has only the latest total, which a later adjustment moves, so that line rebuilds its own from the
 * frozen parts and the adjustments made by then, held at zero as the backend holds it.
 */
function totalAtFinalize(invoice: CreatorInvoice, at: string): string {
  const { finalizedTotal } = invoice.breakdown;
  if (finalizedTotal !== undefined) return formatRupiah(finalizedTotal);

  const moment = Date.parse(at);
  const adjusted = invoice.adjustments
    .filter((adjustment) => Date.parse(adjustment.createdAt) <= moment)
    .reduce((sum, adjustment) => sum + adjustment.amount, 0);
  const { fixedAmount, extraAmount, bonusAmount, penaltyAmount } = invoice;
  return formatRupiah(Math.max(0, fixedAmount + extraAmount + (bonusAmount ?? 0) - penaltyAmount + adjusted));
}

/** An adjustment's line in the prototype's words, its minus right against the Rp. */
function adjustmentText({ actorName, reason, amount }: Pick<AdjustmentLine, "actorName" | "reason" | "amount">): string {
  const moved = amount < 0 ? `−${formatRupiah(-amount)}` : `+${formatRupiah(amount)}`;
  return `${actorName ?? ADMIN_LABEL} menambah penyesuaian: ${reason} (${moved})`;
}

/**
 * The "added" line of every adjustment, in the words it was added with (AC 8). An edit rewrites
 * the adjustment and a delete takes it away, so its first change keeps the first amount and
 * reason, and a delete keeps when it was added. A change recorded before those were kept leaves
 * today's words, and a deleted adjustment without its date has no line of its own to give.
 */
function addedAdjustments(invoice: CreatorInvoice): ActivityEntry[] {
  const changes = invoice.adjustmentChanges ?? [];
  const firstChange = (id: string) => changes.find((change) => change.adjustmentId === id);
  const entry = (id: string, at: string, words: Parameters<typeof adjustmentText>[0]): ActivityEntry => {
    const first = firstChange(id);
    const original =
      first?.oldReason == null ? words : { ...words, amount: first.oldAmount, reason: first.oldReason };
    return { kind: "event", id, text: adjustmentText(original), at };
  };

  const live = invoice.adjustments.map((adjustment) => entry(adjustment.id, adjustment.createdAt, adjustment));
  const gone = changes.flatMap((change) =>
    change.action === "deleted" &&
    change.adjustmentId &&
    change.adjustmentCreatedAt &&
    !invoice.adjustments.some((adjustment) => adjustment.id === change.adjustmentId)
      ? [
          entry(change.adjustmentId, change.adjustmentCreatedAt, {
            actorName: undefined,
            reason: change.reason,
            amount: change.oldAmount,
          }),
        ]
      : [],
  );
  return [...live, ...gone];
}

/**
 * The invoice's story, oldest first, as the prototype's activity tab tells it: every step it
 * reached and every adjustment woven together with the comments. At the same moment a step comes
 * first, then an adjustment, then a comment. An admin is named as the API names them, by name else
 * email, as the Content Detail timeline does (PBI-23, 23.11).
 */
export function invoiceActivity(
  invoice: CreatorInvoice,
  /** How each step reads; the creator's words unless the admin's are handed in. */
  texts: ActivityText = EVENT_TEXT,
): ActivityEntry[] {
  const events: ActivityEntry[] = (Object.keys(texts) as (keyof ReachedAt)[]).flatMap((step) => {
    const at = invoice.reachedAt[step];
    if (at === null) return [];
    const words = texts[step];
    const text = typeof words === "string" ? words : words(actingAdmin(invoice, step), totalAtFinalize(invoice, at));
    return [{ kind: "event" as const, id: step, text, at }];
  });
  const adjustments = addedAdjustments(invoice);
  const comments: ActivityEntry[] = invoice.comments.map((comment) => ({
    kind: "comment",
    id: comment.id,
    author: comment.authorName,
    text: comment.text,
    at: comment.createdAt,
  }));

  // A stable sort keeps this order among entries of the same moment: every step ahead of a comment.
  return [
    ...events,
    ...adjustments,
    ...rateChangeEvents(invoice.rateChanges),
    ...adjustmentChangeEvents(invoice.adjustmentChanges),
    ...lineChangeEvents(invoice.breakdown.lineChanges),
    ...comments,
  ].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at),
  );
}

/** A refusal of one of the creator's moves, worded for the creator. */
export const CREATOR_REFUSALS = {
  UNAUTHENTICATED: "Sesi kamu sudah berakhir. Masuk lagi untuk melanjutkan.",
  FORBIDDEN: "Akses ditolak",
  INVOICE_NOT_FOUND: "Invoice tidak ditemukan.",
  INVALID_INVOICE_TRANSITION: "Status invoice sudah berubah. Muat ulang halaman untuk melihat status terbaru.",
  // PBI-32 (32.4, AC 11): an admin changed the invoice after the creator opened it.
  INVOICE_CHANGED: "Invoice baru saja diubah Admin. Cek lagi sebelum konfirmasi.",
  GENERIC: "Permintaan tidak dapat diproses. Coba lagi.",
} as const;
