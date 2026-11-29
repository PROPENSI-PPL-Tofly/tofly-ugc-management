"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CharLimit } from "@/components/ui/char-limit";
import { InfoTip } from "@/components/ui/info-tip";
import { REASON_MAX_LENGTH } from "@/lib/invoice-adjustment";
import type {
  LineCorrectionDraft,
  LineCorrectionErrors,
} from "@/lib/line-correction";

const FIELD =
  "rounded-(--radius-control) border border-rule bg-surface px-3 py-1.5";

/**
 * The inline Ubah Nominal form under one penalty or bonus line of a Final invoice (PBI-32, 32.3),
 * as the prototype draws it: the new amount and the reason, with Batal, Hapus dari Penalti or
 * Hapus dari Bonus, and Simpan. It holds the draft and its own check; the moves, their toasts
 * and the invoice read again are the host's (useLineCorrections).
 */
export function LineCorrectionForm({
  name,
  systemAmount,
  start,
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
  const id = useId();
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    amountRef.current?.focus();
  }, []);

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
      </div>

      <div className="flex flex-col gap-1.5 text-[13px]">
        <label htmlFor={`${id}-reason`} className="font-semibold">
          Alasan
        </label>
        <textarea
          id={`${id}-reason`}
          rows={2}
          maxLength={REASON_MAX_LENGTH}
          aria-describedby={`${id}-count`}
          value={draft.reason}
          onChange={(event) =>
            setDraft({ ...draft, reason: event.target.value })
          }
          className={FIELD}
        />
        <CharLimit
          id={`${id}-count`}
          length={Array.from(draft.reason).length}
          max={REASON_MAX_LENGTH}
        />
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost">Batal</Button>
        <Button variant="danger-outline">Hapus dari Penalti</Button>
        <Button variant="accent">Simpan</Button>
      </div>
    </section>
  );
}
