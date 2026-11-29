"use server";

// Server-side only: the two moves an admin makes on a running invoice (PBI-12, subtask 12.2):
// add a manual adjustment and freeze the amounts. Both go to 12.1's endpoints with the browser's
// session and nothing else, and both answer in a result the form can render — a refusal is an
// answer, not an exception, so the modal stays honest instead of vanishing on a 409.
//
// The draft is validated here as well as in the form: the server is the authority, and a client
// that skipped the form must hear the same words as one that did not.

import { backendDelete, backendPatch, backendPost, backendPut } from "./backend.server";
import { isUuid } from "./creator-detail";
import { toFinalizeReport, type FinalizeReport } from "./finalize-report";
import {
  adjustmentAmount,
  adjustmentReason,
  refusalMessage,
  REFUSAL_MESSAGES,
  validateAdjustment,
  type AdjustmentDraft,
  type AdjustmentErrors,
} from "./invoice-adjustment";
import {
  lineCorrectionBody,
  validateLineCorrection,
  type LineCorrectionDraft,
  type LineTarget,
} from "./line-correction";
import { currentRole } from "./session.server";

/** What an invoice move comes to: done, or why it was refused. */
export type ActionOutcome =
  | { ok: true }
  | { ok: false; code: string; message: string; fieldErrors?: AdjustmentErrors };

/**
 * What Finalize comes to: frozen, or why it was refused — with its report either way (28.2).
 * The report rides the success answer and the pending-bonus refusal alike, so the dialog can
 * name the links the last sync left behind (AC 8) and what still waits (AC 9).
 */
export type FinalizeOutcome =
  | { ok: true; report: FinalizeReport }
  | { ok: false; code: string; message: string; report: FinalizeReport };

/** What every failure says when there is no operator-facing message to show. */
const GENERIC_FAILURE = "Permintaan tidak dapat diproses. Coba lagi.";

function refuse(code: string, message: string, fieldErrors?: AdjustmentErrors): ActionOutcome {
  return fieldErrors ? { ok: false, code, message, fieldErrors } : { ok: false, code, message };
}

/** The coded refusals of the invoice lifecycle read for an admin; unknown ones stand as sent. */
function readRefusal(status: number, body: Record<string, unknown>): ActionOutcome {
  const code = typeof body.code === "string" ? body.code : `HTTP_${status}`;
  const said = typeof body.message === "string" ? body.message : "";
  return refuse(code, refusalMessage(code) ?? (said !== "" ? said : GENERIC_FAILURE));
}

/** Sends one move and reads its answer; `send` is the request, so every method shares the reading. */
async function move(send: () => Promise<Response>): Promise<ActionOutcome> {
  const response = await send();

  if (response.ok) return { ok: true };

  // Only a message written for the operator passes through; anything else is generic (OWASP A05).
  let parsed: Record<string, unknown> = {};
  try {
    parsed = (await response.json()) as Record<string, unknown>;
  } catch {
    return refuse(`HTTP_${response.status}`, GENERIC_FAILURE);
  }

  // A lifecycle refusal can come as a 422 too (INVOICE_DATA_INCOMPLETE, INVOICE_BONUS_PENDING);
  // its code says so, where a field check sends errors instead.
  if (response.status === 422 && typeof parsed.code !== "string") {
    const errors = parsed.errors as AdjustmentErrors | undefined;
    return refuse(
      "INVALID",
      typeof parsed.message === "string" ? parsed.message : GENERIC_FAILURE,
      errors,
    );
  }

  if (response.status >= 400 && response.status < 500) {
    return readRefusal(response.status, parsed);
  }

  return refuse(`HTTP_${response.status}`, GENERIC_FAILURE);
}

/** The path guards every invoice move shares: an id the API would take and an admin asking. */
async function allowed(contractId: string): Promise<ActionOutcome | null> {
  if (typeof contractId !== "string" || !isUuid(contractId)) {
    return refuse("INVOICE_NOT_FOUND", REFUSAL_MESSAGES.INVOICE_NOT_FOUND);
  }
  if ((await currentRole()) !== "admin") {
    return refuse("FORBIDDEN", "Hanya admin yang dapat mengubah invoice.");
  }
  return null;
}

/**
 * Adds one manual adjustment to a running invoice. The amount and the reason are checked here
 * first, in the backend's own words, and the actor and the timestamp stay the server's to set.
 */
export async function addInvoiceAdjustment(
  contractId: string,
  draft: AdjustmentDraft,
): Promise<ActionOutcome> {
  const blocked = await allowed(contractId);
  if (blocked) return blocked;

  const fieldErrors = validateAdjustment(draft);
  if (Object.keys(fieldErrors).length > 0) {
    return refuse("INVALID", "Data penyesuaian tidak valid", fieldErrors);
  }

  return move(() => backendPost(`/invoices/${contractId}/adjustments`, adjustmentBody(draft)));
}

/** What the API takes for an adjustment: the amount read as a number, the reason trimmed. */
function adjustmentBody(draft: AdjustmentDraft) {
  return { amount: adjustmentAmount(draft), reason: adjustmentReason(draft) };
}

/**
 * One adjustment's path, or why there is none: the invoice's guards first, then an adjustment
 * id the API would take, so neither id can climb out of its path into another route (OWASP A01).
 */
async function adjustmentPath(contractId: string, adjustmentId: string): Promise<string | ActionOutcome> {
  const blocked = await allowed(contractId);
  if (blocked) return blocked;
  if (typeof adjustmentId !== "string" || !isUuid(adjustmentId)) {
    return refuse("ADJUSTMENT_NOT_FOUND", REFUSAL_MESSAGES.ADJUSTMENT_NOT_FOUND);
  }
  return `/invoices/${contractId}/adjustments/${adjustmentId}`;
}

/**
 * "Ubah" on one adjustment (PBI-32, 32.4): a new amount and reason under the same rules as adding
 * one (AC 6), until the creator acknowledges. The contract is 32.2's, assumed until it is merged.
 */
export async function updateInvoiceAdjustment(
  contractId: string,
  adjustmentId: string,
  draft: AdjustmentDraft,
): Promise<ActionOutcome> {
  const path = await adjustmentPath(contractId, adjustmentId);
  if (typeof path !== "string") return path;

  const fieldErrors = validateAdjustment(draft);
  if (Object.keys(fieldErrors).length > 0) {
    return refuse("INVALID", "Data penyesuaian tidak valid", fieldErrors);
  }

  return move(() => backendPatch(path, adjustmentBody(draft)));
}

/** "Hapus" on one adjustment (PBI-32, 32.4), once the admin confirmed it. */
export async function deleteInvoiceAdjustment(contractId: string, adjustmentId: string): Promise<ActionOutcome> {
  const path = await adjustmentPath(contractId, adjustmentId);
  if (typeof path !== "string") return path;

  return move(() => backendDelete(path));
}

/** The platforms a bonus line can be on, as 32.1's checkLinePlatform knows them. */
const LINE_PLATFORMS: readonly string[] = ["instagram", "tiktok"];

/**
 * One line's path, or why there is none: the invoice's guards first, then a target 32.1 has a
 * route for. The target comes from the browser, so a content id that is not a UUID, a platform
 * the app does not have or a part without lines never reaches the URL (OWASP A01:2025).
 */
async function linePath(contractId: string, target: LineTarget): Promise<string | ActionOutcome> {
  const blocked = await allowed(contractId);
  if (blocked) return blocked;

  const missing = refuse("INVOICE_LINE_NOT_FOUND", REFUSAL_MESSAGES.INVOICE_LINE_NOT_FOUND);
  if (!isUuid(target.contentId)) return missing;
  if (target.component === "penalty") return `/invoices/${contractId}/lines/penalty/${target.contentId}`;
  if (target.component === "bonus" && LINE_PLATFORMS.includes(target.platform)) {
    return `/invoices/${contractId}/lines/performance-bonus/${target.contentId}/${target.platform}`;
  }
  return missing;
}

/**
 * "Ubah Nominal" on one penalty or bonus line of a Final invoice (PBI-32, 32.3): its new amount,
 * 0 to take it out of the total, and why. Sent to 32.1, which keeps the system amount beside it.
 */
export async function correctInvoiceLine(
  contractId: string,
  target: LineTarget,
  draft: LineCorrectionDraft,
): Promise<ActionOutcome> {
  const path = await linePath(contractId, target);
  if (typeof path !== "string") return path;

  // Checked here too: this action is a public endpoint, not only the form's (OWASP A06:2025).
  const fieldErrors = validateLineCorrection(draft);
  if (Object.keys(fieldErrors).length > 0) {
    return refuse("INVALID", "Data koreksi tidak valid", fieldErrors);
  }

  return move(() => backendPut(path, lineCorrectionBody(draft)));
}

/** "Kembalikan ke Hitungan Sistem" (32.3): the line back at what Finalize froze, once confirmed. */
export async function revertInvoiceLine(contractId: string, target: LineTarget): Promise<ActionOutcome> {
  const path = await linePath(contractId, target);
  if (typeof path !== "string") return path;

  return move(() => backendDelete(path));
}

/**
 * Freezes a finished invoice: the amounts stop moving with the formula and the content. The
 * server decides whether the contract has really ended and whether anything still waits for
 * data; its refusals come back worded for the admin. `acceptPendingBonus` says the admin was told
 * the bonus still waits for performance data and freezes it at what was measured; only a real
 * `true` says so.
 */
export async function finalizeInvoice(
  contractId: string,
  { acceptPendingBonus }: { acceptPendingBonus?: boolean } = {},
): Promise<FinalizeOutcome> {
  const blocked = await allowed(contractId);
  if (blocked) return { ...blocked, report: { lastSync: null, bonusGaps: null } };

  const response = await backendPost(`/invoices/${contractId}/finalize`, {
    acceptPendingBonus: acceptPendingBonus === true,
  });

  // Finalize's answer carries its report on both outcomes: the frozen invoice's last sync
  // (AC 8) and the pending-bonus refusal's waiting list (AC 9). A body that cannot be read
  // answers with no report, never one the dialog would have made up (OWASP A05).
  let parsed: Record<string, unknown> = {};
  try {
    parsed = (await response.json()) as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  const report = toFinalizeReport(parsed);

  if (response.ok) return { ok: true, report };

  if (response.status === 422 && typeof parsed.code !== "string") {
    const errors = parsed.errors as AdjustmentErrors | undefined;
    return {
      ...refuse(
        "INVALID",
        typeof parsed.message === "string" ? parsed.message : GENERIC_FAILURE,
        errors,
      ),
      report,
    };
  }

  if (response.status >= 400 && response.status < 500) {
    return { ...readRefusal(response.status, parsed), report };
  }

  return { ...refuse(`HTTP_${response.status}`, GENERIC_FAILURE), report };
}
