// What an emailed code stands in front of (SCRUM-330): the Strategy behind AdminCodePrompt. The
// prompt owns everything the admin sees (sending on open, the six boxes, the countdown, resending,
// the wrong and expired lines) and asks its challenge only how to send a code and how to check one.
// The 15-minute session confirmation (PBI-23) and the one-change email code are two challenges
// behind the same prompt, so neither copies the other's screen.

import {
  CONFIRMATION_MINUTES,
  requestConfirmation,
  verifyConfirmation,
  type ConfirmationRequest,
  type SensitiveAction,
} from "@/lib/admin-users-api";

/** How a check came out; a right code carries what it unlocked. */
export type ChallengeVerify<T> =
  | { kind: "confirmed"; value: T }
  | { kind: "wrong"; attemptsLeft?: number }
  | { kind: "expired" }
  | { kind: "failed" };

export interface CodeChallenge<T> {
  /** What needs the code, as the prompt's first line names it. */
  purpose: string;
  /** A line under it about what one code covers, or null when there is nothing to add. */
  note: string | null;
  /** Emails a code. */
  request(): Promise<ConfirmationRequest>;
  /** Checks six digits. */
  verify(code: string): Promise<ChallengeVerify<T>>;
}

const ACTION_NAME: Record<SensitiveAction, string> = {
  role_change: "Mengubah peran",
  deactivate: "Menonaktifkan admin",
  add_super_admin: "Menambah Super Admin",
  reactivate_super_admin: "Mengaktifkan kembali Super Admin",
};

/** The PBI-23 confirmation: one code covers this session for 15 minutes, and says until when. */
export function sessionChallenge(action: SensitiveAction): CodeChallenge<string> {
  return {
    purpose: ACTION_NAME[action],
    note: `Setelah dikonfirmasi, perubahan berikutnya tidak perlu kode selama ${CONFIRMATION_MINUTES} menit.`,
    request: requestConfirmation,
    async verify(code) {
      const outcome = await verifyConfirmation(code);
      return outcome.kind === "confirmed"
        ? { kind: "confirmed", value: outcome.expiresAt }
        : outcome;
    },
  };
}
