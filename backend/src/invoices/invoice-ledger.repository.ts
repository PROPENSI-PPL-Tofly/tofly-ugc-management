import type { Prisma } from '@prisma/client';
import { ADMIN_ACCOUNT_SELECT } from '../contents/content-event-actors.js';
import { INVOICE_ADJUSTMENT_READ_SELECT } from './invoice-rows.js';
import { ADJUSTMENT_CHANGES } from './adjustment-change.js';
import { RATE_CHANGES } from './rate-change.js';

/** A saved invoice with what its view shows: adjustments, who finalized it and the rate changes. */
export const LIFECYCLE_SELECT = {
  contract_id: true,
  snapshot: true,
  acknowledged_at: true,
  paid_at: true,
  finalizer: { select: ADMIN_ACCOUNT_SELECT },
  adjustments: {
    select: INVOICE_ADJUSTMENT_READ_SELECT,
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  },
  rate_changes: RATE_CHANGES,
  adjustment_changes: ADJUSTMENT_CHANGES,
  version: true,
} satisfies Prisma.invoicesSelect;

/** The columns of a saved invoice the listing reads before paging, adjustments left out. */
export const LISTING_SELECT = {
  id: true,
  contract_id: true,
  snapshot: true,
  acknowledged_at: true,
  paid_at: true,
} satisfies Prisma.invoicesSelect;

export type InvoiceLifecycleRow = Prisma.invoicesGetPayload<{
  select: typeof LIFECYCLE_SELECT;
}>;

/** The account columns that name an admin, with the id that keys them. */
export const ADMIN_ACCOUNT_ROW_SELECT = {
  id: true,
  ...ADMIN_ACCOUNT_SELECT,
} satisfies Prisma.usersSelect;

export type AdminAccountRow = Prisma.usersGetPayload<{
  select: typeof ADMIN_ACCOUNT_ROW_SELECT;
}>;

export type InvoiceListingRow = Prisma.invoicesGetPayload<{
  select: typeof LISTING_SELECT;
}>;

export type InvoiceAdjustmentRow = Prisma.invoice_adjustmentsGetPayload<{
  select: typeof INVOICE_ADJUSTMENT_READ_SELECT & { invoice_id: true };
}>;

/**
 * Where the invoices an admin has already saved are read from: each one's lifecycle, its adjustments
 * and what they add up to. A port (Repository), like InvoiceRosterRepository for the running
 * invoice's inputs, so InvoicesService asks for rows without knowing how they are queried, and its
 * tests can hand in a stand-in instead of a database. Reads only; saving is InvoiceCommandService's.
 */
export interface InvoiceLedgerRepository {
  /** The saved invoice of each requested contract, with its adjustments, oldest first. */
  lifecycleOf(contractIds: string[]): Promise<InvoiceLifecycleRow[]>;
  /** The id, snapshot and the creator's moves of each requested contract's saved invoice. */
  listingsOf(contractIds: string[]): Promise<InvoiceListingRow[]>;
  /** What each requested invoice's adjustments add up to, summed by the database. */
  adjustmentTotalsOf(
    invoiceIds: string[],
  ): Promise<Map<string, Prisma.Decimal | null>>;
  /** The adjustment rows of every requested invoice, oldest first. */
  adjustmentsOf(invoiceIds: string[]): Promise<InvoiceAdjustmentRow[]>;
  /** The admins behind corrected lines, by id, with the columns that name them. */
  adminAccountsOf(userIds: string[]): Promise<AdminAccountRow[]>;
}

/** Nest injection token for InvoiceLedgerRepository, since an interface does not exist at runtime. */
export const INVOICE_LEDGER_REPOSITORY = Symbol('INVOICE_LEDGER_REPOSITORY');
