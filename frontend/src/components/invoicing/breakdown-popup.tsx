"use client";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Modal } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import {
  BREAKDOWN_TITLES,
  breakdownPopup,
  type BreakdownKind,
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

/** The lines of a breakdown that has arrived, with their total and any note under them. */
export function BreakdownLines({
  kind,
  breakdown,
  onOpenContent,
  audience = "admin",
}: Readonly<{
  kind: BreakdownKind;
  breakdown: InvoiceBreakdown;
  onOpenContent: (contentId: string) => void;
  /**
   * Who reads the lines. The creator is told which ones an admin corrected and why, as
   * "Disesuaikan Admin" (PBI-32, AC 10); the admin's own wording is 32.3's.
   */
  audience?: "admin" | "creator";
}>) {
  const view = breakdownPopup(kind, breakdown);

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
          <ul className="divide-y divide-dashed divide-rule">
            {view.lines.map((line) => {
              const { contentId } = line;

              return (
                <li key={line.key} className={ROW}>
                  <div className="min-w-0">
                    {contentId === null ? (
                      <strong className="wrap-anywhere">{line.name}</strong>
                    ) : (
                      <button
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
                  </div>
                  <span className={`whitespace-nowrap tabular-nums ${TONES[line.tone]}`}>
                    {line.amount}
                  </span>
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
