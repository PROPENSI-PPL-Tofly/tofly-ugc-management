// The shape every part of an invoice shares. Each part (fixed rate, additional content fee,
// performance bonus, penalty) is its own InvoiceComponent, so the calculator only adds up
// whatever components it is given: a new kind of pay is a new component, not an edit to the
// calculator.

import {
  COMMITTED_STATUSES,
  type ContentStatus,
} from '../contents/content-lifecycle.js';
import type { link_data_state } from '@prisma/client';
import type {
  LineCorrection,
  LineCorrectionEntry,
} from './line-correction.js';
import type { PerformanceMetric, RateFormula } from './rate-formula.js';

export type SocialPlatform = 'instagram' | 'tiktok';
export type ContentType = 'evergreen' | 'specific';

/** Who measured a link's numbers: the last sync or an admin's manual entry; null if neither yet. */
export type LinkSource = 'synced' | 'manual' | null;

/**
 * One of a content's video links (PBI-38) with its performance numbers (PBI-27). Null is no
 * data yet, never 0. A content cross-posted on two platforms has one link per platform.
 */
export type InvoiceLink = {
  platform: SocialPlatform;
  /** Its data state (PBI-27): why a missing number is missing, e.g. sync_failed. */
  state: link_data_state;
  source: LinkSource;
  /** When a sync last brought this link's numbers; null if none ever did. */
  lastSyncedAt: Date | null;
  /** When an admin last typed its numbers in; null if none ever did. */
  manualAt: Date | null;
} & Record<PerformanceMetric, number | null>;

export interface InvoiceContent {
  id: string;
  name: string;
  type: ContentType;
  status: ContentStatus;
  /** Postgres `date`, midnight UTC. */
  deadline: Date;
  /**
   * Postgres `date`, midnight UTC: the day the first link was handed in (PBI-38). A later link
   * never moves it, so lateness is judged on this day.
   */
  videoSubmittedAt: Date | null;
  /** Its links, first handed in first; only links whose platform is known. */
  links: readonly InvoiceLink[];
}

export interface InvoiceContract {
  id: string;
  /** Postgres `date`, midnight UTC. */
  startDate: Date;
  /** Postgres `date`, midnight UTC. */
  endDate: Date;
  /** Paid in full for the contract period, whatever the number of items delivered. */
  fixedRate: number;
  contentQuota: number;
}

export interface InvoiceContext {
  contract: InvoiceContract;
  contents: readonly InvoiceContent[];
  /** Null while no admin has saved a formula; the parts that need one wait for it. */
  formula: RateFormula | null;
  /** The calculation has no clock of its own; the caller passes today in. */
  today: Date;
}

export type InvoiceComponentKey =
  'fixedRate' | 'additionalContent' | 'performanceBonus' | 'penalty';

/** One content item's share of a component, so every amount can be traced to its content. */
export interface InvoiceLine {
  contentId: string;
  contentName: string;
  amount: number;
  /** What the amount was worked out from, e.g. { daysLate: 5, chargedDays: 3 }; null when unknown. */
  basis: Record<string, number | string | null>;
  /**
   * PBI-32: on a frozen line an admin corrected, the system amount and the reason beside the
   * corrected `amount`; absent on a line at the amount Finalize froze.
   */
  correction?: LineCorrection;
  /** PBI-32: every correction and revert of this frozen line, oldest first; absent if none. */
  corrections?: LineCorrectionEntry[];
}

export type ComponentStatus = 'calculated' | 'waiting_for_data';

export interface ComponentResult {
  key: InvoiceComponentKey;
  /** Always zero or more; `sign` on the component says whether it adds or subtracts. Null while waiting for data. */
  amount: number | null;
  status: ComponentStatus;
  lines: InvoiceLine[];
}

export interface InvoiceComponent {
  readonly key: InvoiceComponentKey;
  /** +1 adds to the total, -1 subtracts from it. */
  readonly sign: 1 | -1;
  calculate(context: InvoiceContext): ComponentResult;
}

/** Whether an admin committed to the content; a pending proposal is not work anyone owes yet. */
export function isCommitted(content: Pick<InvoiceContent, 'status'>): boolean {
  return (COMMITTED_STATUSES as readonly ContentStatus[]).includes(
    content.status,
  );
}

/** A component result with a known amount, from its lines. */
export function calculated(
  key: InvoiceComponentKey,
  lines: InvoiceLine[],
): ComponentResult {
  return {
    key,
    amount: lines.reduce((sum, line) => sum + line.amount, 0),
    status: 'calculated',
    lines,
  };
}

/**
 * A component result whose amount is not known yet: no formula saved, or content still without
 * the data it is measured on. `lines` keeps whatever is already known, so it can still be traced.
 */
export function waitingForData(
  key: InvoiceComponentKey,
  lines: InvoiceLine[] = [],
): ComponentResult {
  return { key, amount: null, status: 'waiting_for_data', lines };
}
