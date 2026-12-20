"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CharLimit } from "@/components/ui/char-limit";
import { InfoTip } from "@/components/ui/info-tip";
import { REASON_MAX_LENGTH } from "@/lib/invoice-adjustment";
import {
  limitReason,
  validateLineCorrection,
  type LineCorrectionDraft,
  type LineCorrectionErrors,
} from "@/lib/line-correction";

const FIELD =
  "rounded-(--radius-control) border border-rule bg-surface px-3 py-1.5";

/** One field's message, or nothing when the field is fine. */
function FieldError({ message }: Readonly<{ message?: string }>) {
  return message ? (
    <span role="alert" className="text-xs text-red-ink">
      {message}
    </span>
  ) : null;
}

/**
 * The inline Ubah Nominal form under one penalty or bonus line of a Final invoice (PBI-32, 32.3),
 * as the prototype draws it: the new amount and the reason, with Batal, Hapus dari Penalti or
 * Hapus dari Bonus, and Simpan. It holds the draft and its own check; the moves, their toasts
 * and the invoice read again are the host's (useLineCorrections).
 */
export function LineCorrectionForm({
  name,
  part,
  systemAmount,
  start,
  busy,
  refusal,
  errors,
  onCancel,
  onSave,
  onRemove,
}: Readonly<{
  /** The line's content, which names the form. */
  name: string;
  part: "penalty" | "bonus";
  /** What the system counted, formatted, for the amount's tip. */
  systemAmount: string;
  /** The amount and the reason the line stands at now. */
  start: { amount: number; reason: string };
  /** True while a move is on its way. */
  busy: boolean;
  /** Why the last move did not go through, for the form as a whole; null when nothing needs saying. */
  refusal: string | null;
  /** The server's messages per field. */
  errors: LineCorrectionErrors;
  onCancel: () => void;
  onSave: (draft: LineCorrectionDraft) => void;
  onRemove: (reason: string) => void;
}>) {
  const [draft, setDraft] = useState<LineCorrectionDraft>({
    amount: String(start.amount),
    reason: start.reason,
  });
  const [shown, setShown] = useState<LineCorrectionErrors>({});
  const id = useId();
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    amountRef.current?.focus();
  }, []);

  // The same check the server action makes, so the admin hears it before anything is sent.
  function save() {
    const found = validateLineCorrection(draft);
    setShown(found);
    if (Object.keys(found).length === 0) onSave(draft);
  }

  // Hapus dari … sends 0 whatever the amount field holds, so only the reason is checked.
  function remove() {
    const found = validateLineCorrection({ amount: "0", reason: draft.reason });
    setShown(found);
    if (Object.keys(found).length === 0) onRemove(draft.reason);
  }

  return (
    <section
      aria-label={`Ubah Nominal ${name}`}
      className="mt-2 flex flex-col gap-3 rounded-(--radius-control) border border-rule bg-surface-2 p-3"
    >
      <div className="flex flex-col gap-1.5 text-[13px]">
        <span className="flex items-center gap-1">
          <label htmlFor={`${id}-amount`} className="font-semibold">
            Nominal Baru (Rp)
          </label>
          <InfoTip
            label="Info Nominal Baru (Rp)"
            text={`Hitungan sistem: ${systemAmount}`}
          />
        </span>
        <input
          ref={amountRef}
          id={`${id}-amount`}
          type="text"
          inputMode="numeric"
          maxLength={11}
          value={draft.amount}
          onChange={(event) =>
            setDraft({ ...draft, amount: event.target.value })
          }
          className={FIELD}
        />
        <FieldError message={shown.amount ?? errors.amount} />
      </div>

      <div className="flex flex-col gap-1.5 text-[13px]">
        <label htmlFor={`${id}-reason`} className="font-semibold">
          Alasan
        </label>
        <textarea
          id={`${id}-reason`}
          rows={2}
          aria-describedby={`${id}-count`}
          value={draft.reason}
          // No maxLength: a browser counts it in UTF-16 units, which would stop 500 emoji at 250.
          // Each typed or pasted value is kept within 500 code points instead, as 32.1 counts.
          onChange={(event) =>
            setDraft({ ...draft, reason: limitReason(event.target.value) })
          }
          className={FIELD}
        />
        <CharLimit
          id={`${id}-count`}
          length={Array.from(draft.reason).length}
          max={REASON_MAX_LENGTH}
        />
        <FieldError message={shown.reason ?? errors.reason} />
      </div>

      {refusal ? (
        <p role="alert" className="text-[13px] text-red-ink">
          {refusal}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Batal
        </Button>
        <Button variant="danger-outline" onClick={remove} disabled={busy}>
          {part === "penalty" ? "Hapus dari Penalti" : "Hapus dari Bonus"}
        </Button>
        <Button variant="accent" onClick={save} disabled={busy}>
          Simpan
        </Button>
      </div>
    </section>
  );
}
