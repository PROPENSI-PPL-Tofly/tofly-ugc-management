// Server-side only: the window "Ajukan Konten" opens on (PBI-14, 14.2), read while Task Saya
// renders. It goes through the creator's own /me/invoices and the shared deadline buffer, both
// read with the session through next/headers, so it stays apart from the module the form imports.

import { fetchMyInvoices } from "./creator-invoice.server";
import { proposalWindowFor, type ProposalWindow } from "./creator-proposal";
import { fetchDeadlineBuffer } from "./deadline-buffer.server";

// Open with the days the creator may propose a deadline on; closed with no running contract or
// no day left (AC 3); failed when a read failed, which is not a "no", so Task Saya says so.
export type ProposalAccess =
  | { kind: "open"; window: ProposalWindow }
  | { kind: "closed" }
  | { kind: "failed" };

/**
 * Whether the creator may propose today, and on which days. Neither a "no" nor a failed read
 * takes Task Saya's list down; the API judges every proposal again anyway (AC 3).
 */
export async function loadProposalWindow(today: string): Promise<ProposalAccess> {
  try {
    const [invoices, bufferDays] = await Promise.all([fetchMyInvoices(), fetchDeadlineBuffer()]);
    const window = proposalWindowFor(invoices, today, bufferDays);
    return window ? { kind: "open", window } : { kind: "closed" };
  } catch {
    return { kind: "failed" };
  }
}
