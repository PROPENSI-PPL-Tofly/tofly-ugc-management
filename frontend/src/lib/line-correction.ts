// The Ubah Nominal form's own rules (PBI-32, subtask 32.3): what a correction of one penalty or
// bonus line on a Final invoice must say. Pure module — no React, no fetch — so the inline form
// and the server action read the same rules, tested without a DOM.

export const AMOUNT_REQUIRED = "Nominal wajib diisi";
export const REASON_REQUIRED = "Alasan wajib diisi";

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
  if (draft.amount === "") errors.amount = AMOUNT_REQUIRED;
  // Trimmed first, as checkLineCorrection does: spaces alone are no reason.
  if (draft.reason.trim() === "") errors.reason = REASON_REQUIRED;
  return errors;
}
