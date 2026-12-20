import { useId, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { AdjustmentLine } from "@/lib/invoice-adjustment";
import { adjustmentLabel } from "@/lib/invoice-adjustment";
import { formatTimestamp } from "@/lib/format";

/**
 * What an admin may do to the adjustments while the invoice can still move (PBI-32, 32.4). The
 * host owns the state and the requests; the list only shows the moves and where the form goes.
 */
export interface AdjustmentControls {
  /** The adjustment whose form is open in its place; null while none is. */
  editing: string | null;
  /** The form drawn in place of the adjustment being edited. */
  editor: ReactNode;
  /** True while another form is open in the panel (Tambah Penyesuaian): no move is offered. */
  locked: boolean;
  /** Why the last move did not go through; null when nothing needs saying. */
  notice: string | null;
  onEdit: (adjustment: AdjustmentLine) => void;
  onDelete: (adjustment: AdjustmentLine) => void;
}

/**
 * The manual adjustments of one invoice, as the breakdown lists them: what each one moved, why,
 * and when. Rendered as text (OWASP A03), never as anything a reason could pretend to be. Given
 * `controls`, each one also carries "Ubah" and "Hapus", as the prototype draws them; the creator's
 * page gives none, so their Rincian only reads.
 */
export function AdjustmentLines({
  adjustments,
  controls,
}: Readonly<{ adjustments: readonly AdjustmentLine[]; controls?: AdjustmentControls }>) {
  // Prefixes each reason's id, so the buttons of two lists on one page never point at one.
  const idPrefix = useId();
  const reasonId = (adjustment: AdjustmentLine) => `${idPrefix}-reason-${adjustment.id}`;
  // As in the prototype: one form at a time, and no move beside it.
  const movable = controls !== undefined && controls.editing === null && !controls.locked;

  return (
    <>
      {controls?.notice ? (
        <p role="alert" className="text-[13px] text-red-ink">
          {controls.notice}
        </p>
      ) : null}
      <ul className="flex flex-col gap-1.5 text-[13px]">
        {adjustments.map((adjustment) => (
          <li key={adjustment.id}>
            {controls?.editing === adjustment.id ? (
              controls.editor
            ) : (
              <>
                <div className="flex items-start justify-between gap-4">
                  <span>
                    <span id={reasonId(adjustment)} className="wrap-anywhere">
                      {adjustment.reason}
                    </span>
                    <span className="block text-xs text-muted">{formatTimestamp(adjustment.createdAt)}</span>
                  </span>
                  <span className="whitespace-nowrap tabular-nums">{adjustmentLabel(adjustment.amount)}</span>
                </div>
                {movable ? (
                  // Every line's buttons read the same; its reason says which adjustment they move.
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      className="px-2 py-0.5 text-xs"
                      aria-describedby={reasonId(adjustment)}
                      onClick={() => controls.onEdit(adjustment)}
                    >
                      Ubah
                    </Button>
                    <Button
                      variant="ghost"
                      className="px-2 py-0.5 text-xs"
                      aria-describedby={reasonId(adjustment)}
                      onClick={() => controls.onDelete(adjustment)}
                    >
                      Hapus
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
