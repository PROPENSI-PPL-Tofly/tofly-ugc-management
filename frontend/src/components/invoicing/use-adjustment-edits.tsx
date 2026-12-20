"use client";

import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { deleteInvoiceAdjustment } from "@/lib/invoice-actions.server";
import { ACKNOWLEDGED_MEANWHILE, adjustmentLabel, type AdjustmentLine } from "@/lib/invoice-adjustment";
import { AdjustmentForm } from "./adjustment-form";
import type { AdjustmentControls } from "./adjustment-lines";

/** What the admin is told after each move on an adjustment, in the prototype's words (AC 7). */
export const ADJUSTMENT_UPDATED = "Penyesuaian diperbarui.";
export const ADJUSTMENT_DELETED = "Penyesuaian dihapus.";

const FAILED = "Permintaan tidak dapat diproses. Coba lagi.";

/**
 * "Ubah" and "Hapus" on an invoice's adjustments (PBI-32, 32.4): which one is being edited, the
 * confirmation before one is deleted, and why a delete did not go through. The requests are the
 * server actions'; what happens after a move (the toast, the invoice read again) is the host's,
 * through `onMutated`.
 *
 * Nothing is offered on an invoice that can no longer move (`editable`, AC 12): the host reads it
 * from the invoice's status, and the API refuses with 409 anyway. When that 409 comes because the
 * creator acknowledged while the panel was open, the host is told through `onStale`, so it reads
 * the invoice again and the moves go at once.
 */
export function useAdjustmentEdits({
  contractId,
  editable,
  locked,
  onMutated,
  onStale,
}: Readonly<{
  contractId: string;
  /** Whether the invoice still takes adjustment moves: Running or Final, not acknowledged. */
  editable: boolean;
  /** True while another form is open in the panel, so only one is ever open. */
  locked: boolean;
  /** A move was accepted, with what to tell the admin; the invoice reads again. */
  onMutated: (message: string) => void;
  /** The creator acknowledged meanwhile, with what to tell the admin; the invoice reads again. */
  onStale: (message: string) => void;
}>): { controls: AdjustmentControls | undefined; dialog: ReactNode } {
  const [editing, setEditing] = useState<AdjustmentLine | null>(null);
  const [deleting, setDeleting] = useState<AdjustmentLine | null>(null);
  // True while a DELETE is on its way: no move is offered, so a second press sends no second one.
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function remove(adjustment: AdjustmentLine) {
    setDeleting(null);
    setRemoving(true);
    try {
      const outcome = await deleteInvoiceAdjustment(contractId, adjustment.id);
      if (outcome.ok) {
        onMutated(ADJUSTMENT_DELETED);
        return;
      }
      setNotice(outcome.message);
      if (outcome.code === ACKNOWLEDGED_MEANWHILE) onStale(outcome.message);
    } catch {
      setNotice(FAILED);
    } finally {
      setRemoving(false);
    }
  }

  if (!editable) return { controls: undefined, dialog: null };

  const controls: AdjustmentControls = {
    editing: editing?.id ?? null,
    editor: editing ? (
      <AdjustmentForm
        contractId={contractId}
        editing={editing}
        onClose={() => setEditing(null)}
        onMutated={() => {
          setEditing(null);
          onMutated(ADJUSTMENT_UPDATED);
        }}
        onStale={onStale}
      />
    ) : null,
    locked: locked || removing,
    notice,
    onEdit: (adjustment) => {
      setNotice(null);
      setEditing(adjustment);
    },
    onDelete: (adjustment) => {
      setNotice(null);
      setDeleting(adjustment);
    },
  };

  const dialog = deleting ? (
    <ConfirmDialog
      title="Hapus penyesuaian ini?"
      message={`${adjustmentLabel(deleting.amount)} · ${deleting.reason}`}
      confirmLabel="Hapus"
      cancelLabel="Batal"
      onConfirm={() => void remove(deleting)}
      onCancel={() => setDeleting(null)}
    />
  ) : null;

  return { controls, dialog };
}
