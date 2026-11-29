// The three moves on a penalty or bonus line of a Final invoice (PBI-32, subtask 32.3), as
// commands: Ubah Nominal (correct), Hapus dari Penalti / Bonus (remove) and Kembalikan ke
// Hitungan Sistem (revert). Pure module — no React — so each move is tested on its own.
//
// Command pattern: each move is an object that knows what to ask first, how to run and what to
// say once it is done. The runner hook (use-line-corrections) is the invoker: it runs any move the
// same way — confirm if asked, one at a time, a toast or a refusal — without knowing which one it
// holds. The server actions are the receiver, handed in so the commands never import them.

import type { ActionOutcome } from "./invoice-actions.server";
import type { LineCorrectionDraft, LineTarget } from "./line-correction";

/** What the server actions do for a line: the commands' receiver. */
export interface LineMoveReceiver {
  correct(
    contractId: string,
    target: LineTarget,
    draft: LineCorrectionDraft,
  ): Promise<ActionOutcome>;
  revert(contractId: string, target: LineTarget): Promise<ActionOutcome>;
}

/** The line a move is made on, as the Rincian shows it. */
export interface MovableLine {
  target: LineTarget;
  name: string;
  /** What Finalize froze, formatted; null on a line no admin has corrected. */
  systemAmount: string | null;
}

/** What to ask before a move runs, in a ConfirmDialog. */
export interface LineMoveConfirm {
  title: string;
  message: string;
  confirmLabel: string;
}

/** One move on one line: the command. */
export interface LineMove {
  /** Asked before it runs; null runs it at once. */
  confirm: LineMoveConfirm | null;
  /** The toast once it is done. */
  done: string;
  run(): Promise<ActionOutcome>;
}

/** Ubah Nominal: the line at the typed amount, for the typed reason. */
export function correctMove(
  receiver: LineMoveReceiver,
  contractId: string,
  line: MovableLine,
  draft: LineCorrectionDraft,
): LineMove {
  return {
    confirm: null,
    done: "Nominal diperbarui.",
    run: () => receiver.correct(contractId, line.target, draft),
  };
}

/** What a removed line was part of, as its toast names it. */
const PART: Record<LineTarget["component"], string> = {
  penalty: "penalti",
  bonus: "bonus",
};

/** Hapus dari Penalti / Hapus dari Bonus: the line at 0, out of the total, for the typed reason. */
export function removeMove(
  receiver: LineMoveReceiver,
  contractId: string,
  line: MovableLine,
  reason: string,
): LineMove {
  return {
    confirm: null,
    done: `Baris dihapus dari ${PART[line.target.component]}.`,
    run: () =>
      receiver.correct(contractId, line.target, { amount: "0", reason }),
  };
}

/**
 * Kembalikan ke Hitungan Sistem: the line back at what Finalize froze. Only a corrected line has
 * one to go back to, so its system amount is known; the admin confirms before anything is sent.
 */
export function revertMove(
  receiver: LineMoveReceiver,
  contractId: string,
  line: MovableLine & { systemAmount: string },
): LineMove {
  return {
    confirm: {
      title: "Kembalikan ke hitungan sistem?",
      message: `"${line.name}" kembali ke ${line.systemAmount}.`,
      confirmLabel: "Kembalikan",
    },
    done: "Nominal dikembalikan ke hitungan sistem.",
    run: () => receiver.revert(contractId, line.target),
  };
}
