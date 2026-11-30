// The Ubah Nominal form's own rules (PBI-32, subtask 32.3): what a correction of one penalty or
// bonus line on a Final invoice must say. Pure module — no React, no fetch — so the inline form
// and the server action read the same rules, tested without a DOM.

import { MAX_ADJUSTMENT, REASON_MAX_LENGTH } from "./invoice-adjustment";
import type { InvoiceStatus } from "./invoice";
import type { BonusPlatform } from "./invoice-breakdown";

export const AMOUNT_REQUIRED = "Nominal wajib diisi";
export const AMOUNT_INVALID = "Nominal harus angka bulat, 0 atau lebih";
export const AMOUNT_TOO_LARGE = "Nominal maksimal Rp10.000.000";
export const REASON_REQUIRED = "Alasan wajib diisi";
export const REASON_TOO_LONG = "Alasan maksimal 500 karakter";

/**
 * A whole number of rupiah, 0 or more, in plain ASCII digits with no leading zero. Matched as
 * text rather than read by Number(), which would take "1e5" as 100000, "0x10" as 16 and the
 * Indonesian "50.000" as 50.
 */
const WHOLE_RUPIAH = /^(0|[1-9]\d*)$/;

export interface LineCorrectionDraft {
  /** What was typed, before anything reads it as a number. */
  amount: string;
  reason: string;
}

/** One message per field that needs fixing; a field without one is fine. */
export interface LineCorrectionErrors {
  amount?: string;
  reason?: string;
}

export function validateLineCorrection(
  draft: LineCorrectionDraft,
): LineCorrectionErrors {
  const errors: LineCorrectionErrors = {};
  const amount = draft.amount.trim();
  if (amount === "") errors.amount = AMOUNT_REQUIRED;
  else if (!WHOLE_RUPIAH.test(amount)) errors.amount = AMOUNT_INVALID;
  // Safe as a plain comparison: past 2^53 Number() rounds and past ~1e308 it is Infinity, but
  // either stays far above the limit, so a huge amount never rounds down into one that passes.
  else if (Number(amount) > MAX_ADJUSTMENT) errors.amount = AMOUNT_TOO_LARGE;
  // Trimmed first, as checkLineCorrection does: spaces alone are no reason. Counted in Unicode
  // code points with Array.from, as it counts, not in the UTF-16 units .length gives.
  const reason = Array.from(draft.reason.trim());
  if (reason.length === 0) errors.reason = REASON_REQUIRED;
  else if (reason.length > REASON_MAX_LENGTH) errors.reason = REASON_TOO_LONG;
  return errors;
}

/** What PUT /invoices/:contractId/lines/… takes (32.1): built field by field, never spread. */
export interface LineCorrectionBody {
  amount: number;
  reason: string;
}

/**
 * The body of a correction, for a draft validateLineCorrection took. Named field by field so a
 * caller cannot slip in what stays the server's: the system amount, who and when (OWASP A08).
 */
export function lineCorrectionBody(
  draft: LineCorrectionDraft,
): LineCorrectionBody {
  return { amount: Number(draft.amount.trim()), reason: draft.reason.trim() };
}

/**
 * Which line a correction moves, as 32.1's routes name it: a penalty line by its content, a bonus
 * line by its content and platform.
 */
export type LineTarget =
  | { component: "penalty"; contentId: string }
  | { component: "bonus"; contentId: string; platform: BonusPlatform };

/**
 * Whether the penalty and bonus lines can be corrected: on a Final invoice only, until the creator
 * acknowledges it (AC 1, 5, 12), as 32.1's assertCanCorrectLines says. The API refuses the rest.
 */
export function canCorrectLines(status: InvoiceStatus): boolean {
  return status === "finalized";
}

/**
 * The reason as the Alasan field keeps it: within 500 characters counted in code points, as 32.1
 * counts them, so typing or pasting past the limit is cut there. A browser's maxLength counts
 * UTF-16 units instead and would stop 250 emoji short of what the backend takes.
 */
export function limitReason(reason: string): string {
  const points = Array.from(reason);
  return points.length > REASON_MAX_LENGTH
    ? points.slice(0, REASON_MAX_LENGTH).join("")
    : reason;
}
