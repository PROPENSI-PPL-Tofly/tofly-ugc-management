import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ADMIN_ACCOUNT_ROW_SELECT,
  LIFECYCLE_SELECT,
  LISTING_SELECT,
  type AdminAccountRow,
  type InvoiceAdjustmentRow,
  type InvoiceLedgerRepository,
  type InvoiceLifecycleRow,
  type InvoiceListingRow,
} from './invoice-ledger.repository.js';
import { INVOICE_ADJUSTMENT_READ_SELECT } from './invoice-rows.js';

/** The tables this repository reads, and only those; a test hands in a stub of just them. */
export type InvoiceLedgerClient = Pick<
  PrismaService,
  'invoices' | 'invoice_adjustments' | 'users'
>;

/** InvoiceLedgerRepository on Prisma: the only place the saved invoices and their adjustments are read. */
@Injectable()
export class PrismaInvoiceLedgerRepository implements InvoiceLedgerRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: InvoiceLedgerClient,
  ) {}

  lifecycleOf(contractIds: string[]): Promise<InvoiceLifecycleRow[]> {
    return this.prisma.invoices.findMany({
      where: { contract_id: { in: contractIds } },
      select: LIFECYCLE_SELECT,
    });
  }

  listingsOf(contractIds: string[]): Promise<InvoiceListingRow[]> {
    return this.prisma.invoices.findMany({
      where: { contract_id: { in: contractIds } },
      select: LISTING_SELECT,
    });
  }

  async adjustmentTotalsOf(
    invoiceIds: string[],
  ): Promise<Map<string, Prisma.Decimal | null>> {
    const sums = await this.prisma.invoice_adjustments.groupBy({
      by: ['invoice_id'],
      where: { invoice_id: { in: invoiceIds } },
      _sum: { amount: true },
    });

    return new Map(sums.map((sum) => [sum.invoice_id, sum._sum.amount]));
  }

  adjustmentsOf(invoiceIds: string[]): Promise<InvoiceAdjustmentRow[]> {
    return this.prisma.invoice_adjustments.findMany({
      where: { invoice_id: { in: invoiceIds } },
      select: { ...INVOICE_ADJUSTMENT_READ_SELECT, invoice_id: true },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
  }

  adminAccountsOf(userIds: string[]): Promise<AdminAccountRow[]> {
    return this.prisma.users.findMany({
      where: { id: { in: userIds } },
      select: ADMIN_ACCOUNT_ROW_SELECT,
    });
  }
}
