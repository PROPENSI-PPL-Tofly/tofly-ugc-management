"use client";

import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import {
  ContentDetailPanel,
  type Decision,
} from "@/components/content-detail/content-detail-panel";
import { invoiceTitle, type InvoiceRow } from "@/lib/invoice";
import type { BreakdownKind, InvoiceBreakdown } from "@/lib/invoice-breakdown";
import { loadInvoiceBreakdown } from "@/lib/invoice-breakdown.server";
import { canAdjust } from "@/lib/invoice-adjustment";
import { canCorrectLines } from "@/lib/line-correction";
import { AdjustmentForm } from "./adjustment-form";
import { BreakdownPopup, type BreakdownStatus } from "./breakdown-popup";
import { InvoiceActions } from "./invoice-actions";
import { InvoiceComments } from "./invoice-comments";
import { InvoicePaymentSection } from "./invoice-payment-section";
import { InvoiceRincian } from "./invoice-rincian";
import { useAdjustmentEdits } from "./use-adjustment-edits";
import { useLineCorrections } from "./use-line-corrections";

/** What the admin is told after each move made in Rincian, in the prototype's words. */
export const ADJUSTED_MESSAGE = "Penyesuaian ditambahkan.";
export const PROOF_SENT_MESSAGE = "Bukti pembayaran terkirim, menunggu konfirmasi creator.";

/** One money column, or "all" for the whole invoice in one panel (Rincian). */
export type BreakdownView = BreakdownKind | "all";

/** Where a creator's breakdown comes from: null when there is none to show. */
export type BreakdownLoader = (
  creatorId: string,
  contractId: string,
) => Promise<InvoiceBreakdown | null>;

interface OpenBreakdown {
  kind: BreakdownView;
  row: InvoiceRow;
  /** Null until it arrives, and when there is none. */
  breakdown: InvoiceBreakdown | null;
  status: BreakdownStatus;
}

/**
 * The Rincian with Ubah and Hapus on each adjustment (PBI-32, 32.4) while the invoice can still
 * move (AC 6, 12), and Ubah Nominal on each penalty and bonus line of a Final one (32.3). Its own
 * component, so what is being edited lives as long as the panel does and is gone once it closes.
 * One form is open at a time: each kind of move is locked while the other's form is open.
 */
function AdjustableRincian({
  adjusting,
  onMoved,
  ...rincian
}: Readonly<
  ComponentProps<typeof InvoiceRincian> & {
    /** True while Tambah Penyesuaian is open, so only one form is. */
    adjusting: boolean;
    onMoved: (message: string) => void;
  }
>) {
  const edits = useAdjustmentEdits({
    contractId: rincian.row.contractId,
    editable: canAdjust(rincian.row.invoiceStatus),
    locked: adjusting,
    onMutated: onMoved,
    // Read again like any move, with the refusal as what the admin is told.
    onStale: onMoved,
  });
  const lines = useLineCorrections({
    contractId: rincian.row.contractId,
    editable: canCorrectLines(rincian.row.invoiceStatus),
    locked: adjusting || edits.controls?.editing != null,
    onMutated: onMoved,
    onStale: onMoved,
  });
  // While a line's form is open, the adjustments offer no move either.
  const adjustmentControls =
    edits.controls && lines.controls?.editing ? { ...edits.controls, locked: true } : edits.controls;

  return (
    <>
      <InvoiceRincian {...rincian} adjustmentControls={adjustmentControls} lineControls={lines.controls} />
      {edits.dialog}
      {lines.dialog}
    </>
  );
}

/**
 * What a breakdown read is kept under: the creator and the four amounts their row shows. While
 * the amounts stay the same the breakdown is reused; once the table is read again with other
 * amounts, the popup asks again, so it can never disagree with the cell it was opened from.
 */
function readKey(row: InvoiceRow): string {
  return [
    row.creatorId,
    row.contractId,
    row.fixedAmount,
    row.extraAmount,
    row.bonusAmount,
    row.penaltyAmount,
  ].join("|");
}

/**
 * The breakdown popups of the Rate & Invoicing table (PBI-8, subtask 8.5), held once for every
 * row: `open` is what a BreakdownAmount cell calls, and `layers` is rendered once beside the
 * table. A content's name in a popup opens the shared Content Detail panel in its place, so one
 * layer is on screen at a time, as in the prototype; closing the panel brings the breakdown back.
 *
 * The breakdown is read when a popup opens, not with the table: the table needs four numbers a
 * row, a popup needs every content behind one of them. It is read once per creator and amounts
 * (see readKey), so the other three columns of the same row open at once.
 *
 * A decision taken in the panel closes both and forgets what was read: it can move a content in
 * or out of a column. `onDecided` is where the table reads its invoices again.
 *
 * Dependency Inversion: the loader comes in as a parameter, the server action by default, so a
 * test or another page hands in its own without this hook knowing.
 */
export function useBreakdownPopups({
  load = loadInvoiceBreakdown,
  onDecided,
  onMutated,
  rows,
}: Readonly<{
  load?: BreakdownLoader;
  onDecided?: (decision: Decision) => void;
  /** An invoice move was accepted, with what to tell the admin; the table reads its invoices again. */
  onMutated?: (message: string) => void;
  /**
   * The rows the table shows now. An open Rincian follows its own row in them, so after a move
   * the panel stays open and shows the status and amounts the table read again.
   */
  rows?: readonly InvoiceRow[];
}> = {}): {
  open: (kind: BreakdownView, row: InvoiceRow) => void;
  layers: ReactNode;
} {
  const [popup, setPopup] = useState<OpenBreakdown | null>(null);
  const [contentId, setContentId] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const read = useRef(new Map<string, InvoiceBreakdown>());
  // Only the latest request may fill the popup: an answer for a popup since closed is dropped.
  const latest = useRef(0);

  function fetchFor(kind: BreakdownView, row: InvoiceRow) {
    const request = ++latest.current;
    setPopup({ kind, row, breakdown: null, status: "loading" });

    load(row.creatorId, row.contractId).then(
      (breakdown) => {
        if (request !== latest.current) return;
        if (breakdown) read.current.set(readKey(row), breakdown);
        // Null is an answer, not a failure: there is nothing to show, and asking again won't help.
        setPopup({ kind, row, breakdown, status: breakdown ? "ready" : "missing" });
      },
      () => {
        if (request !== latest.current) return;
        setPopup({ kind, row, breakdown: null, status: "failed" });
      },
    );
  }

  function open(kind: BreakdownView, row: InvoiceRow) {
    setAdjusting(false);
    const known = read.current.get(readKey(row));
    if (known) {
      latest.current += 1;
      setPopup({ kind, row, breakdown: known, status: "ready" });
      return;
    }
    fetchFor(kind, row);
  }

  function closeAll() {
    latest.current += 1;
    setAdjusting(false);
    setContentId(null);
    setPopup(null);
  }

  let layers: ReactNode = null;
  if (popup && contentId) {
    // Keyed by content so another name remounts the panel rather than leaving the previous
    // content on screen while the next loads.
    layers = (
      <ContentDetailPanel
        key={contentId}
        contentId={contentId}
        role="admin"
        onClose={() => setContentId(null)}
        onDecided={(decision) => {
          read.current.clear();
          closeAll();
          onDecided?.(decision);
        }}
        // An edit keeps the panel open (PBI-25): a moved deadline can change a content's
        // lateness and penalty, so the breakdown under the panel is read again. The panel's own
        // refresh already re-reads the table.
        onEdited={() => {
          read.current.clear();
          fetchFor(popup.kind, popup.row);
        }}
      />
    );
  } else if (popup?.kind === "all") {
    // The table's fresh row once it has been read again; the one the panel opened with until then.
    const row = rows?.find((each) => each.contractId === popup.row.contractId) ?? popup.row;
    // A move keeps the panel open (prototype): what was read is forgotten and the breakdown is
    // read again, while the table reads its rows again and hands the panel the new one.
    const moved = (message: string) => {
      read.current.clear();
      setAdjusting(false);
      fetchFor("all", row);
      onMutated?.(message);
    };

    layers = (
      <AdjustableRincian
        adjusting={adjusting}
        onMoved={moved}
        row={row}
        breakdown={popup.breakdown}
        status={popup.status}
        onRetry={() => fetchFor("all", row)}
        onClose={closeAll}
        onOpenContent={setContentId}
        actions={
          <InvoiceActions
            row={row}
            onAdjust={() => setAdjusting(true)}
            onMutated={moved}
            onOpenContent={setContentId}
          />
        }
        editor={
          adjusting ? (
            <AdjustmentForm
              contractId={row.contractId}
              onClose={() => setAdjusting(false)}
              onMutated={() => moved(ADJUSTED_MESSAGE)}
              onStale={moved}
            />
          ) : null
        }
        upload={
          // An upload keeps the panel on the uploaded file; the table reads its rows again.
          <InvoicePaymentSection
            contractId={row.contractId}
            status={row.invoiceStatus}
            onUploaded={() => {
              read.current.clear();
              onMutated?.(PROOF_SENT_MESSAGE);
            }}
          />
        }
        thread={<InvoiceComments contractId={row.contractId} />}
      />
    );
  } else if (popup) {
    layers = (
      <BreakdownPopup
        kind={popup.kind}
        creatorName={invoiceTitle(popup.row)}
        breakdown={popup.breakdown}
        status={popup.status}
        onRetry={() => fetchFor(popup.kind, popup.row)}
        onClose={closeAll}
        onOpenContent={setContentId}
      />
    );
  }

  return { open, layers };
}
