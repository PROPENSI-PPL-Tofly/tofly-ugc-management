"use client";

import { useState, type ReactNode } from "react";
import { formatRupiah } from "@/lib/format";
import type { BreakdownKind } from "@/lib/invoice-breakdown";
import type { CorrectableLine, LineControls } from "./breakdown-popup";
import { LineCorrectionForm } from "./line-correction-form";

/** The line whose Ubah Nominal form is open, and the part it is in. */
interface OpenLine {
  kind: BreakdownKind;
  line: CorrectableLine;
}

/**
 * Ubah Nominal, Hapus dari Penalti / Bonus and Kembalikan ke Hitungan Sistem on the penalty and
 * bonus lines of a Final invoice (PBI-32, 32.3): which line's form is open, the move waiting on its
 * confirmation, and why the last one did not go through. What happens after a move (the toast, the
 * invoice read again) is the host's, through `onMutated` and `onStale`.
 */
export function useLineCorrections({
  editable,
}: Readonly<{
  contractId: string;
  /** Whether the lines still move: a Final invoice the creator has not acknowledged (AC 1, 12). */
  editable: boolean;
  /** True while another form is open in the panel, so only one is ever open. */
  locked: boolean;
  /** A move was accepted, with what to tell the admin; the invoice reads again. */
  onMutated: (message: string) => void;
  /** The invoice moved meanwhile, with what to tell the admin; the invoice reads again. */
  onStale: (message: string) => void;
}>): { controls: LineControls | undefined; dialog: ReactNode } {
  const [open, setOpen] = useState<OpenLine | null>(null);

  if (!editable) return { controls: undefined, dialog: null };

  const controls: LineControls = {
    editing: open ? { kind: open.kind, key: open.line.key } : null,
    editor: open ? (
      <LineCorrectionForm
        name={open.line.name}
        part={open.line.movable.target.component}
        // A line no admin has corrected stands at what the system counted.
        systemAmount={
          open.line.correction?.systemAmount ??
          formatRupiah(open.line.movable.amount)
        }
        start={open.line.movable}
        busy={false}
        refusal={null}
        errors={{}}
        onCancel={() => setOpen(null)}
        onSave={() => {}}
        onRemove={() => {}}
      />
    ) : null,
    locked: false,
    notice: null,
    onEdit: (kind, line) => setOpen({ kind, line }),
    onRevert: () => {},
  };

  return { controls, dialog: null };
}
