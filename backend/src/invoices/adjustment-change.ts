// An edit or delete of an invoice's adjustment (PBI-32, 32.2), as the invoice's "Aktivitas" tells
// it (AC 8). History only: what the invoice pays is read from the adjustments themselves.
import type { Prisma } from '@prisma/client';
import { adminName } from '../contents/content-event-actors.js';

export const ADJUSTMENT_CHANGES = {
  select: {
    id: true,
    action: true,
    old_amount: true,
    new_amount: true,
    reason: true,
    old_reason: true,
    adjustment_id: true,
    adjustment_created_at: true,
    created_at: true,
    users: { select: { email: true, name: true } },
  },
  orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
} satisfies Prisma.invoices$adjustment_changesArgs;

export type AdjustmentChangeRow = Prisma.invoice_adjustment_changesGetPayload<{
  select: typeof ADJUSTMENT_CHANGES.select;
}>;

export interface AdjustmentChangeDto {
  id: string;
  action: 'updated' | 'deleted';
  /** What the adjustment moved before: positive adds, negative takes away. */
  oldAmount: number;
  /** What it moves now; null once deleted. */
  newAmount: number | null;
  /** Why it was edited; for a delete, what the adjustment was for. */
  reason: string;
  /** The admin who changed it, named as every admin action is; null in the creator's answer. */
  actorName: string | null;
  /** ISO instant. */
  createdAt: string;
  /** Which adjustment changed, so Aktivitas keeps its "added" line after an edit or delete. */
  adjustmentId: string;
  /** The reason the adjustment had before; null on a change recorded before it was kept. */
  oldReason: string | null;
  /** When the adjustment was added (ISO instant); null on a change recorded before it was kept. */
  adjustmentCreatedAt: string | null;
}

function actionOf(value: string): AdjustmentChangeDto['action'] {
  if (value === 'updated' || value === 'deleted') return value;
  throw new Error('Unknown adjustment change action');
}

export function adjustmentChangeDto(
  row: AdjustmentChangeRow,
): AdjustmentChangeDto {
  return {
    id: row.id,
    action: actionOf(row.action),
    oldAmount: row.old_amount.toNumber(),
    newAmount: row.new_amount?.toNumber() ?? null,
    reason: row.reason,
    actorName: adminName(row.users),
    createdAt: row.created_at.toISOString(),
    adjustmentId: row.adjustment_id,
    oldReason: row.old_reason,
    adjustmentCreatedAt: row.adjustment_created_at?.toISOString() ?? null,
  };
}

/** Named field by field, so a field added for the admin is not shown to the creator. */
export function forCreator({
  id,
  action,
  oldAmount,
  newAmount,
  reason,
  createdAt,
  adjustmentId,
  oldReason,
  adjustmentCreatedAt,
}: AdjustmentChangeDto): AdjustmentChangeDto {
  return {
    id,
    action,
    oldAmount,
    newAmount,
    reason,
    actorName: null,
    createdAt,
    adjustmentId,
    oldReason,
    adjustmentCreatedAt,
  };
}
