"use client";

import { useId, useMemo, useState, type FormEvent } from "react";
import { Field, FIELD } from "@/components/creators/contract-terms-fields";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { adminUserDisplayName, type AdminUser } from "@/lib/admin-users";
import { EMAIL_FORMAT, MAX_EMAIL_LENGTH } from "@/lib/creator-form";
import { AdminCodePrompt } from "./admin-code-prompt";
import { emailChangeChallenge } from "./code-challenge";

type Step = "address" | "review" | "code";

/** Where a Super Admin who changed their own email signs in again (lib/login-errors.ts). */
export const EMAIL_CHANGED_LOGIN = "/login?error=email_changed";

/**
 * A regular Admin's email, active or not, or the Super Admin's own; never another Super Admin's,
 * whose agreement the code cannot prove. The backend decides; this only shows the way in.
 */
export function canChangeEmail(user: AdminUser): boolean {
  return user.isSelf === true || user.role === "admin";
}

/** Why the typed address cannot be the new one, or null when it can. */
function addressProblem(value: string, current: string): string | null {
  // An email input drops surrounding spaces itself, so an empty value never gets here.
  const email = value.trim();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_FORMAT.test(email)) {
    return "Format email tidak valid";
  }
  if (email.toLowerCase() === current.toLowerCase()) {
    return "Email baru sama dengan email sekarang";
  }
  return null;
}

/**
 * "Ganti Email" (SCRUM-330), opened from Ubah Admin: the new address is typed once, read back
 * beside the old one, and then the code emailed to the Super Admin's own address makes the change.
 * The code proves who asked, not who owns the new address, so the read-back is where a typo is
 * caught. The Super Admin's own email ends their sessions, which the read-back says.
 */
export function ChangeAdminEmail({
  user,
  onClose,
  onDone,
}: {
  user: AdminUser;
  onClose: () => void;
  /** Called once the change is made, with whether it signed the Super Admin out. */
  onDone: (signedOut: boolean) => void;
}) {
  const formId = useId();
  const [step, setStep] = useState<Step>("address");
  const [email, setEmail] = useState("");
  const problem = email === "" ? null : addressProblem(email, user.email);
  const ready = email !== "" && problem === null;
  const newEmail = email.trim().toLowerCase();
  // One challenge per change, so its change id lives across the prompt's resends.
  const challenge = useMemo(() => emailChangeChallenge(user.id, newEmail), [user.id, newEmail]);

  function next(event: FormEvent) {
    event.preventDefault();
    if (ready) {
      setStep("review");
    }
  }

  if (step === "code") {
    return (
      <AdminCodePrompt
        challenge={challenge}
        onConfirmed={({ signedOut }) => onDone(signedOut)}
        onCancel={onClose}
      />
    );
  }

  if (step === "review") {
    return (
      <Modal
        size="compact"
        title="Ganti Email Admin?"
        onClose={onClose}
        footer={
          <>
            <Button type="button" onClick={() => setStep("address")}>
              ‹ Kembali
            </Button>
            <Button type="button" variant="accent" onClick={() => setStep("code")}>
              Kirim Kode
            </Button>
          </>
        }
      >
        <dl className="grid gap-3 text-[13px]">
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted">Email Lama</dt>
            <dd className="text-ink-2 line-through">{user.email}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted">Email Baru</dt>
            <dd className="font-semibold text-ink">{newEmail}</dd>
          </div>
        </dl>
        <p className="mt-3 text-[13px] text-ink-2">
          {user.isSelf
            ? "Sesi kamu akan diakhiri. Masuk lagi dengan email baru."
            : `${adminUserDisplayName(user)} harus masuk dengan email baru. Sesi yang sedang aktif akan diakhiri.`}
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      title="Ganti Email Admin"
      meta={user.email}
      onClose={onClose}
      footer={
        <>
          <Button type="button" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} variant="accent" disabled={!ready}>
            Lanjut
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={next} className="flex flex-col gap-3">
        <Field label="Email baru" error={problem ?? undefined}>
          <input
            className={FIELD}
            type="email"
            value={email}
            maxLength={MAX_EMAIL_LENGTH}
            required
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <p className="text-xs text-muted">
          Kode konfirmasi dikirim ke email kamu, bukan ke email baru.
        </p>
      </form>
    </Modal>
  );
}
