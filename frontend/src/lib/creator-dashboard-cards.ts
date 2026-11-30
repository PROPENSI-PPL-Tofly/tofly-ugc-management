// The creator dashboard's progress and earnings cards (PBI-24, subtask 24.4, AC 11-13), read from
// GET /me/dashboard (backend/src/me/dto/me-dashboard.dto.ts). Pure module: the answer is checked
// field by field before the page trusts it, and the cards' wording lives here so it is tested alone.

import { CREATOR_INVOICES_PATH } from "./creator-invoice";
import { formatRupiahShort } from "./executive-kpi-format";
import { EMPTY, formatDate, formatRupiah, isPlainDay } from "./format";

export interface CreatorDashboardCards {
  /** The current contract's period; null when the creator has none. */
  period: { startDate: string; endDate: string } | null;
  /** Content handed in against what this period owes. */
  sent: number;
  quota: number;
  /** From the running invoice, never a finalized amount. */
  earningsEstimate: number;
  /** Where the earnings card leads: always a page of this app. */
  paymentsHref: string;
}

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * A path of this app: one leading slash, never "//" or "/\", which a browser reads as another
 * host, and no whitespace. Anything else leads to Pembayaran instead (OWASP A01:2025).
 */
const APP_PATH = /^\/(?![/\\])[^\s\\]*$/;

function readPeriod(raw: unknown): CreatorDashboardCards["period"] | undefined {
  if (raw === null) return null;
  const { startDate, endDate } = (raw ?? {}) as Record<string, unknown>;
  if (typeof startDate !== "string" || typeof endDate !== "string") return undefined;
  return isPlainDay(startDate) && isPlainDay(endDate) ? { startDate, endDate } : undefined;
}

/** The two cards, or null when the answer is not one the page can trust (OWASP A10:2025). */
export function readCreatorDashboardCards(raw: unknown): CreatorDashboardCards | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { period, sent, quota, earningsEstimate, paymentsHref } = raw as Record<string, unknown>;
  const readPeriodValue = readPeriod(period);
  if (readPeriodValue === undefined || !isCount(sent) || !isCount(quota) || !isAmount(earningsEstimate)) {
    return null;
  }

  return {
    period: readPeriodValue,
    sent,
    quota,
    earningsEstimate,
    paymentsHref:
      typeof paymentsHref === "string" && APP_PATH.test(paymentsHref) ? paymentsHref : CREATOR_INVOICES_PATH,
  };
}

/** "3/6"; a dash while there is no current contract (AC 13). */
export function sentLabel({ period, sent, quota }: CreatorDashboardCards): string {
  return period ? `${sent}/${quota}` : EMPTY;
}

/** "1 Okt 2026 – 31 Des 2026", or why there is no period. */
export function periodLabel({ period }: CreatorDashboardCards): string {
  return period ? `${formatDate(period.startDate)} – ${formatDate(period.endDate)}` : "Belum ada kontrak aktif";
}

/** The estimate in short form for the card and in full for the tooltip (AC 13). */
export function earningsLabel({ period, earningsEstimate }: CreatorDashboardCards): { short: string; full: string } {
  if (!period) return { short: EMPTY, full: EMPTY };
  return { short: formatRupiahShort(earningsEstimate), full: formatRupiah(earningsEstimate) };
}
