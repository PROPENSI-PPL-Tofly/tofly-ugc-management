// Every edit and delete of an invoice's adjustments (PBI-32, 32.4), as the admin's and the
// creator's answers list them and the invoice's "Aktivitas" tells them (AC 8). Pure module, shared
// by both roles. The list is 32.2's adjustmentChanges, on GET /invoices/:creatorId and /me/invoices.

import type { ActivityEntry } from "./creator-invoice";
import { formatRupiah } from "./format";

/** One edit or delete of an adjustment. */
export interface AdjustmentChange {
  id: string;
  action: "updated" | "deleted";
  /** What the adjustment moved before: positive adds, negative takes away. */
  oldAmount: number;
  /** What it moves now; null once it is deleted. */
  newAmount: number | null;
  /** Why it was changed. */
  reason: string;
  /** Null in the creator's answer, which names no admin. */
  actorName: string | null;
  /** ISO instant. */
  createdAt: string;
  /** Which adjustment changed; null when the answer does not say. */
  adjustmentId?: string | null;
  /** The reason the adjustment had before; null on a change recorded before it was kept. */
  oldReason?: string | null;
  /** When the adjustment was added (ISO); null on a change recorded before it was kept. */
  adjustmentCreatedAt?: string | null;
}

/**
 * What the adjustment moves after the change: a number for an edit, null for a delete, undefined
 * when the entry says neither.
 */
function amountAfter(action: AdjustmentChange["action"], newAmount: unknown): number | null | undefined {
  if (action === "updated") return typeof newAmount === "number" ? newAmount : undefined;
  return newAmount === null ? null : undefined;
}

function readAdjustmentChange(raw: unknown): AdjustmentChange | [] {
  const { id, action, oldAmount, newAmount, reason, actorName, createdAt, adjustmentId, oldReason, adjustmentCreatedAt } =
    (raw ?? {}) as Record<string, unknown>;
  if (action !== "updated" && action !== "deleted") return [];
  const after = amountAfter(action, newAmount);
  if (
    after === undefined ||
    typeof id !== "string" ||
    typeof oldAmount !== "number" ||
    typeof reason !== "string" ||
    typeof createdAt !== "string" ||
    Number.isNaN(Date.parse(createdAt))
  ) {
    return [];
  }
  return {
    id,
    action,
    oldAmount,
    newAmount: after,
    reason,
    actorName: typeof actorName === "string" ? actorName : null,
    createdAt,
    // What keeps the adjustment's "added" line: left out rather than wrong when broken or absent.
    ...(typeof adjustmentId === "string" && { adjustmentId }),
    ...(typeof oldReason === "string" && { oldReason }),
    ...(typeof adjustmentCreatedAt === "string" &&
      !Number.isNaN(Date.parse(adjustmentCreatedAt)) && { adjustmentCreatedAt }),
  };
}

/** What the API lists; an answer without the list has none, and a broken entry is left out. */
export function readAdjustmentChanges(raw: unknown): AdjustmentChange[] {
  return Array.isArray(raw) ? raw.flatMap(readAdjustmentChange) : [];
}

/** An amount as the activity writes what an adjustment moved: "+Rp200.000", "−Rp50.000". */
function moved(amount: number): string {
  return amount < 0 ? `−${formatRupiah(-amount)}` : `+${formatRupiah(amount)}`;
}

/** Each edit and delete as one line of the activity, in the prototype's words, with why (AC 8). */
export function adjustmentChangeEvents(changes: readonly AdjustmentChange[] = []): ActivityEntry[] {
  return changes.map(({ id, oldAmount, newAmount, reason, actorName, createdAt }) => {
    const admin = actorName ?? "Admin";
    // A delete leaves no amount behind (readAdjustmentChanges pairs the two), so it says which.
    const text =
      newAmount === null
        ? `Penyesuaian ${moved(oldAmount)} dihapus · ${admin}. Alasan: ${reason}`
        : `Penyesuaian diubah ${moved(oldAmount)} → ${moved(newAmount)} · ${admin}. Alasan: ${reason}`;
    return { kind: "event", id: `adjustment-${id}`, text, at: createdAt };
  });
}
