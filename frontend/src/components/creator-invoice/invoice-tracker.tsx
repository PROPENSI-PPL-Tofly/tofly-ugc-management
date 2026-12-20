import { Pill } from "@/components/ui/pill";
import type { InvoiceStep, StepState } from "@/lib/creator-invoice";
import { earlyEndPeriodNote } from "@/lib/early-end-display";

/** Why a cancelled invoice has no steps to walk, worded the same for the admin and the creator. */
export const CANCELLED_INVOICE_NOTE =
  "Kontrak diakhiri lebih awal dan invoice ini dibatalkan. Tidak ada yang dibayarkan.";

/**
 * An invoice an early end cancelled is off the pipeline, so in place of the steps it shows its
 * status as a red pill and one line on what that means. `label` is the reader's own word for it;
 * `note`, given to the admin alone, says why in place of the plain line (SCRUM-334).
 */
export function CancelledInvoiceNotice({ label, note }: Readonly<{ label: string; note?: string | null }>) {
  return (
    <div role="group" aria-label="Status invoice" className="mt-4 mb-1 flex flex-wrap items-center gap-2">
      <Pill tone="red">{label}</Pill>
      <p className="text-xs text-muted">{note ?? CANCELLED_INVOICE_NOTE}</p>
    </div>
  );
}

/**
 * "Berakhir lebih awal, semula 31 Des 2026" under the period of a contract ended early, as the
 * prototype draws it in both roles' payment detail (SCRUM-334). Nothing for any other contract.
 */
export function EarlyEndPeriodNote({ originalEndDate }: Readonly<{ originalEndDate?: string }>) {
  return originalEndDate ? (
    <p className="mt-0.5 text-xs text-red-ink">{earlyEndPeriodNote(originalEndDate)}</p>
  ) : null;
}

/** The dot and the line into it, per state, as the prototype's tracker draws them. */
const DOT: Record<StepState, string> = {
  done: "border-green bg-green",
  current: "border-ink bg-surface ring-3 ring-rule-2",
  todo: "border-rule bg-surface",
};

// The line into a step is green once the step is reached; the awaited one is not yet.
const LINE: Record<StepState, string> = {
  done: "bg-green",
  current: "bg-rule",
  todo: "bg-rule",
};

/**
 * How far an invoice has walked: Berjalan → Final → Di-ack Creator → Bukti Bayar → Paid, each
 * reached step green and dated, the ring on the step it waits on next. That step is marked for
 * a screen reader with aria-current and a done one says so in words, so the progress never
 * lives in colour alone (WCAG 1.4.1).
 */
export function InvoiceTracker({ steps }: Readonly<{ steps: readonly InvoiceStep[] }>) {
  return (
    <ol aria-label="Progres invoice" className="mt-4 mb-1 grid max-w-[680px] grid-cols-5">
      {steps.map((step, index) => (
        <li
          key={step.status}
          aria-current={step.state === "current" ? "step" : undefined}
          className={`relative pt-[18px] text-center text-[11.5px] ${step.state === "todo" ? "text-muted" : "text-ink"} ${step.state === "current" ? "font-semibold" : ""}`}
        >
          <span>{step.label}</span>
          {step.state === "done" ? <span className="sr-only">, selesai</span> : null}
          {step.caption === null ? null : (
            <span className="mt-px block text-[10.5px] font-normal text-muted">{step.caption}</span>
          )}
          {/* Drawn after the words, which a reader meets first; placed absolutely, they sit above. */}
          {index > 0 ? (
            <span aria-hidden="true" className={`absolute top-[9px] -left-1/2 h-0.5 w-full ${LINE[step.state]}`} />
          ) : null}
          <span
            aria-hidden="true"
            className={`absolute top-[5px] left-1/2 z-[1] -ml-[5px] size-2.5 rounded-full border-2 ${DOT[step.state]}`}
          />
        </li>
      ))}
    </ol>
  );
}
