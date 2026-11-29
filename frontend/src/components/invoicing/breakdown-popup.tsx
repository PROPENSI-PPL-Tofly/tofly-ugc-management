"use client";

import { useId, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Modal } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import {
  BREAKDOWN_TITLES,
  breakdownPopup,
  type BreakdownKind,
  type BreakdownPopupLine,
  type BreakdownTone,
  type InvoiceBreakdown,
} from "@/lib/invoice-breakdown";

const TONES: Record<BreakdownTone, string> = {
  plain: "text-ink",
  danger: "text-red-ink",
};

/**
 * Where a breakdown stands: on its way, shown, failed to load (worth a retry), or not there to
 * show at all (no retry would bring it).
 */
export type BreakdownStatus = "loading" | "ready" | "failed" | "missing";

const ROW = "flex items-start justify-between gap-4 py-2 text-[12.5px]";

const NAME =
  "cursor-pointer border-none bg-transparent p-0 text-left font-bold text-ink wrap-anywhere transition-colors hover:text-accent-deep focus-visible:text-accent-deep";

/**
 * What an admin may do to the penalty and bonus lines of a Final invoice (PBI-32, 32.3), as
 * AdjustmentControls does for the adjustments: the host (useLineCorrections) owns the state and
 * the requests; the list shows the moves and where the form goes. A content can have a penalty
 * line and a bonus line, so a line is told by its part as well as its key.
 */
export interface LineControls {
  /** The line whose form is open in its place; null while none is. */
  editing: { kind: BreakdownKind; key: string } | null;
  /** The form drawn under the line being corrected. */
  editor: ReactNode;
  /** True while another form is open in the panel or a move is on its way: no move is offered. */
  locked: boolean;
  /** Why the last move did not go through; null when nothing needs saying. */
  notice: string | null;
  onEdit: (kind: BreakdownKind, line: CorrectableLine) => void;
  onRevert: (kind: BreakdownKind, line: CorrectedLine) => void;
}

/** A line 32.1 can correct: what Ubah Nominal needs is there. */
export type CorrectableLine = BreakdownPopupLine & Required<Pick<BreakdownPopupLine, "movable">>;

/** A corrected line: it has a system amount to go back to. */
export type CorrectedLine = CorrectableLine & Required<Pick<BreakdownPopupLine, "correction">>;

const MOVE = "px-2 py-0.5 text-xs";

/** The lines of a breakdown that has arrived, with their total and any note under them. */
export function BreakdownLines({
  kind,
  breakdown,
  onOpenContent,
  audience = "admin",
  controls,
}: Readonly<{
  kind: BreakdownKind;
  breakdown: InvoiceBreakdown;
  onOpenContent: (contentId: string) => void;
  /**
   * Who reads the lines. The creator is told which ones an admin corrected and why, as
   * "Disesuaikan Admin" (PBI-32, AC 10); the admin's own wording is 32.3's.
   */
  audience?: "admin" | "creator";
  /** Ubah Nominal and Kembalikan ke Hitungan Sistem (32.3); none on the creator's page or a popup. */
  controls?: LineControls;
}>) {
  const view = breakdownPopup(kind, breakdown);
  // Prefixes each name's id, so the moves of two lists on one page never point at one.
  const idPrefix = useId();
  // As in the prototype and the adjustments: one form at a time, and no move beside it.
  const movable = controls !== undefined && controls.editing === null && !controls.locked;

  return (
    <>
      {/* The bonus states its tiers first, as the prototype does, even when nothing earned one. */}
      {view.info === null ? null : (
        <div
          role="group"
          aria-label="Aturan bonus"
          className="rounded-(--radius-control) border border-rule bg-surface-2 px-2.5 py-2 text-xs"
        >
          {view.info.map((line, index) => (
            <p key={line} className={index === 0 ? "text-ink" : "mt-0.5 text-muted"}>
              {line}
            </p>
          ))}
        </div>
      )}

      {view.lines.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted">{view.empty}</p>
      ) : (
        <div>
          {controls?.notice ? (
            <p role="alert" className="py-1 text-[13px] text-red-ink">
              {controls.notice}
            </p>
          ) : null}
          <ul className="divide-y divide-dashed divide-rule">
            {view.lines.map((line) => {
              const { contentId, movable: target, correction } = line;
              const nameId = `${idPrefix}-${line.key}`;
              const editing = controls?.editing?.kind === kind && controls.editing.key === line.key;

              return (
                <li key={line.key}>
                  <div className={ROW}>
                    <div className="min-w-0">
                      {contentId === null ? (
                        <strong id={nameId} className="wrap-anywhere">
                          {line.name}
                        </strong>
                      ) : (
                        <button
                          id={nameId}
                          type="button"
                          title="Buka detail konten"
                          className={NAME}
                          onClick={() => onOpenContent(contentId)}
                        >
                          {line.name}
                        </button>
                      )}
                      <p className="text-xs text-muted">{line.detail}</p>
                      {audience === "creator" && line.correction ? (
                        <>
                          <Pill tone="amber">Disesuaikan Admin</Pill>
                          <p className="mt-0.5 text-xs text-muted wrap-anywhere">{`Alasan: ${line.correction.reason}`}</p>
                        </>
                      ) : null}
                      {/* PBI-32 (32.3): the admin reads what the system counted and why it changed. */}
                      {audience === "admin" && line.correction ? (
                        <span className="mt-0.5 flex items-center gap-1">
                          <Pill tone="amber">Diubah Admin</Pill>
                          <InfoTip
                            label="Tentang koreksi"
                            text={
                              <>
                                <span className="block">{`Hitungan sistem: ${line.correction.systemAmount}`}</span>
                                <span className="block wrap-anywhere">{`Alasan: ${line.correction.reason}`}</span>
                              </>
                            }
                          />
                        </span>
                      ) : null}
                      {movable && target ? (
                        <span className="mt-1 flex flex-wrap gap-1">
                          <Button
                            variant="ghost"
                            className={MOVE}
                            aria-describedby={nameId}
                            onClick={() => controls.onEdit(kind, { ...line, movable: target })}
                          >
                            Ubah Nominal
                          </Button>
                          {correction ? (
                            <Button
                              variant="ghost"
                              className={MOVE}
                              aria-describedby={nameId}
                              onClick={() => controls.onRevert(kind, { ...line, movable: target, correction })}
                            >
                              Kembalikan ke Hitungan Sistem
                            </Button>
                          ) : null}
                        </span>
                      ) : null}
                  </div>
                  <span className={`whitespace-nowrap tabular-nums ${TONES[line.tone]}`}>
                    {line.amount}
                  </span>
                  </div>
                  {editing ? controls.editor : null}
                </li>
              );
            })}
          </ul>

          <div className={`${ROW} border-t border-rule font-bold`}>
            <span>Total</span>
            <span className="whitespace-nowrap tabular-nums">{view.total}</span>
          </div>
        </div>
      )}

      {view.note === null ? null : (
        <p role="note" className="text-xs text-muted">
          {view.note}
        </p>
      )}
    </>
  );
}

/**
 * What one money column of a creator's invoice is made of (PBI-8, subtask 8.5): a line per
 * content with how its amount came about, and the column's total. A content's name opens its
 * Content Detail; the popup only reports which one, so the caller decides where the panel goes
 * and the popup stays free of fetching.
 *
 * It opens before its breakdown has arrived, titled already, and says so while it waits; a
 * breakdown that could not be read says that too, with a retry, rather than an empty column
 * that would claim there is nothing in it. A breakdown that is not there to show says that,
 * without a retry that could never succeed. One dialog throughout, so focus stays put when the
 * lines arrive.
 */
export function BreakdownPopup({
  kind,
  creatorName,
  breakdown,
  status,
  onRetry,
  onClose,
  onOpenContent,
}: Readonly<{
  kind: BreakdownKind;
  creatorName: string;
  /** Null until it has been read, and when there is none. */
  breakdown: InvoiceBreakdown | null;
  status: BreakdownStatus;
  onRetry: () => void;
  onClose: () => void;
  /** Called with the id of the content whose name was pressed. */
  onOpenContent: (contentId: string) => void;
}>) {
  let body;
  if (status === "failed") {
    body = (
      <div role="alert" className="flex flex-col items-center gap-3 py-6 text-center text-[13px]">
        <p>Rincian tidak bisa dimuat.</p>
        <Button onClick={onRetry}>Coba lagi</Button>
      </div>
    );
  } else if (status === "missing") {
    body = <p className="py-6 text-center text-[13px] text-muted">Tidak ada rincian untuk creator ini.</p>;
  } else if (breakdown === null) {
    body = (
      <p role="status" className="py-6 text-center text-[13px] text-muted">
        Memuat rincian…
      </p>
    );
  } else {
    body = <BreakdownLines kind={kind} breakdown={breakdown} onOpenContent={onOpenContent} />;
  }

  return (
    <Modal
      title={`${BREAKDOWN_TITLES[kind]} · ${creatorName}`}
      onClose={onClose}
      footer={<Button onClick={onClose}>Tutup</Button>}
    >
      {body}
    </Modal>
  );
}
