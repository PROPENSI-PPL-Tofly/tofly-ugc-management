"use client";

import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatRupiah } from "@/lib/format";
import {
  correctInvoiceLine,
  revertInvoiceLine,
} from "@/lib/invoice-actions.server";
import type { BreakdownKind } from "@/lib/invoice-breakdown";
import type { LineCorrectionErrors } from "@/lib/line-correction";
import {
  correctMove,
  readsAgain,
  removeMove,
  revertMove,
  type LineMove,
  type LineMoveConfirm,
  type LineMoveReceiver,
  type MovableLine,
} from "@/lib/line-moves";
import type { CorrectableLine, LineControls } from "./breakdown-popup";
import { LineCorrectionForm } from "./line-correction-form";

/** The line whose Ubah Nominal form is open, and the part it is in. */
interface OpenLine {
  kind: BreakdownKind;
  line: CorrectableLine;
}

/** What a failed request says, when there is no answer to read. */
const FAILED = "Permintaan tidak dapat diproses. Coba lagi.";

/**
 * The commands' receiver: the server actions that send each move to 32.1. Each is read when a
 * move runs, not when this module loads, as the panel's other moves read theirs.
 */
const RECEIVER: LineMoveReceiver = {
  correct: (contractId, target, draft) =>
    correctInvoiceLine(contractId, target, draft),
  revert: (contractId, target) => revertInvoiceLine(contractId, target),
};

/** A line as the commands name it: where it goes, what it is called and what Finalize froze. */
function subject(line: CorrectableLine): MovableLine {
  return {
    target: line.movable.target,
    name: line.name,
    systemAmount: line.correction?.systemAmount ?? null,
  };
}

/**
 * Ubah Nominal, Hapus dari Penalti / Bonus and Kembalikan ke Hitungan Sistem on the penalty and
 * bonus lines of a Final invoice (PBI-32, 32.3): which line's form is open, the move waiting on its
 * confirmation, and why the last one did not go through. What happens after a move (the toast, the
 * invoice read again) is the host's, through `onMutated` and `onStale`.
 */
export function useLineCorrections({
  contractId,
  editable,
  locked,
  onMutated,
  onStale,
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
  // A move held while its ConfirmDialog asks; nothing is sent until the admin confirms.
  const [asking, setAsking] = useState<{
    move: LineMove;
    confirm: LineMoveConfirm;
  } | null>(null);
  // True while a move is on its way: nothing else is offered, so one press sends one request.
  const [busy, setBusy] = useState(false);
  // Why the last move did not go through: per field for a 422, else for the move as a whole.
  const [errors, setErrors] = useState<LineCorrectionErrors>({});
  const [refusal, setRefusal] = useState<string | null>(null);

  // Another form opening in the panel closes this one, so only one is ever open. Adjusted while
  // rendering, as React advises for state that follows a prop, rather than in an effect: React
  // renders again before painting, so the two forms are never on screen together.
  const [wasLocked, setWasLocked] = useState(locked);
  if (locked !== wasLocked) {
    setWasLocked(locked);
    if (locked) setOpen(null);
  }

  // The invoker: any move runs the same way, whichever one it is.
  async function run(move: LineMove) {
    setBusy(true);
    setErrors({});
    setRefusal(null);
    try {
      const outcome = await move.run();
      if (outcome.ok) {
        setOpen(null);
        onMutated(move.done);
      } else if (readsAgain(outcome)) {
        // The invoice moved under the admin (OWASP A10:2025): read it again, the move goes.
        setOpen(null);
        onStale(outcome.message);
      } else if (outcome.fieldErrors) {
        setErrors(outcome.fieldErrors);
      } else {
        setRefusal(outcome.message);
      }
    } catch {
      // A request that never answered says only to try again, and the form keeps what was typed.
      setRefusal(FAILED);
    } finally {
      setBusy(false);
    }
  }

  // Every move comes in here: one that asks first waits for its confirmation, the others run.
  function invoke(move: LineMove) {
    if (move.confirm) setAsking({ move, confirm: move.confirm });
    else void run(move);
  }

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
        busy={busy}
        refusal={refusal}
        errors={errors}
        onCancel={() => setOpen(null)}
        onSave={(draft) =>
          invoke(correctMove(RECEIVER, contractId, subject(open.line), draft))
        }
        onRemove={(reason) =>
          invoke(removeMove(RECEIVER, contractId, subject(open.line), reason))
        }
      />
    ) : null,
    locked: locked || busy,
    // With no form open (a revert), the refusal is said above the lines.
    notice: open ? null : refusal,
    onEdit: (kind, line) => {
      setErrors({});
      setRefusal(null);
      setOpen({ kind, line });
    },
    onRevert: (_kind, line) =>
      invoke(
        revertMove(RECEIVER, contractId, {
          ...subject(line),
          systemAmount: line.correction.systemAmount,
        }),
      ),
  };

  const dialog = asking ? (
    <ConfirmDialog
      title={asking.confirm.title}
      message={asking.confirm.message}
      confirmLabel={asking.confirm.confirmLabel}
      cancelLabel="Batal"
      // Going back to what the system counted throws nothing away: the brand colour, not red.
      confirmVariant="accent"
      onConfirm={() => {
        setAsking(null);
        void run(asking.move);
      }}
      onCancel={() => setAsking(null)}
    />
  ) : null;

  return { controls, dialog };
}
