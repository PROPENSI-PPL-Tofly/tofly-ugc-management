import { Prisma } from '@prisma/client';
import { INVOICE_ADJUSTMENT_READ_SELECT } from './invoice-rows.js';
import {
  ADMIN_ACCOUNT_ROW_SELECT,
  LIFECYCLE_SELECT,
  LISTING_SELECT,
} from './invoice-ledger.repository.js';
import {
  PrismaInvoiceLedgerRepository,
  type InvoiceLedgerClient,
} from './prisma-invoice-ledger.repository.js';

describe('PrismaInvoiceLedgerRepository', () => {
  const prisma = {
    invoices: { findMany: vi.fn() },
    invoice_adjustments: { findMany: vi.fn(), groupBy: vi.fn() },
    users: { findMany: vi.fn() },
  };
  const repository = new PrismaInvoiceLedgerRepository(
    prisma as unknown as InvoiceLedgerClient,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.invoices.findMany.mockResolvedValue([]);
    prisma.invoice_adjustments.findMany.mockResolvedValue([]);
    prisma.invoice_adjustments.groupBy.mockResolvedValue([]);
    prisma.users.findMany.mockResolvedValue([]);
  });

  describe('lifecycleOf', () => {
    it("reads the requested contracts' saved invoices with their adjustments, oldest first, in one query", async () => {
      // Act
      await repository.lifecycleOf(['contract-1', 'contract-2']);

      // Assert
      expect(prisma.invoices.findMany).toHaveBeenCalledExactlyOnceWith({
        where: { contract_id: { in: ['contract-1', 'contract-2'] } },
        select: LIFECYCLE_SELECT,
      });
      expect(LIFECYCLE_SELECT.adjustments).toEqual({
        select: INVOICE_ADJUSTMENT_READ_SELECT,
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      });
    });

    it('answers the rows as the database gives them', async () => {
      // Arrange
      const rows = [{ contract_id: 'contract-1' }];
      prisma.invoices.findMany.mockResolvedValue(rows);

      // Act
      const result = await repository.lifecycleOf(['contract-1']);

      // Assert
      expect(result).toBe(rows);
    });
  });

  describe('listingsOf', () => {
    it("reads each requested contract's invoice id, snapshot and the creator's two moves, without its adjustments", async () => {
      // Act
      await repository.listingsOf(['contract-1']);

      // Assert
      expect(prisma.invoices.findMany).toHaveBeenCalledExactlyOnceWith({
        where: { contract_id: { in: ['contract-1'] } },
        select: LISTING_SELECT,
      });
      expect(Object.keys(LISTING_SELECT).sort()).toEqual([
        'acknowledged_at',
        'contract_id',
        'id',
        'paid_at',
        'snapshot',
      ]);
    });
  });

  describe('adjustmentTotalsOf', () => {
    it('lets the database sum each invoice’s adjustments', async () => {
      // Act
      await repository.adjustmentTotalsOf(['invoice-1', 'invoice-2']);

      // Assert
      expect(
        prisma.invoice_adjustments.groupBy,
      ).toHaveBeenCalledExactlyOnceWith({
        by: ['invoice_id'],
        where: { invoice_id: { in: ['invoice-1', 'invoice-2'] } },
        _sum: { amount: true },
      });
    });

    it('answers each invoice’s sum, null where the database has none', async () => {
      // Arrange
      const sum = new Prisma.Decimal('150000');
      prisma.invoice_adjustments.groupBy.mockResolvedValue([
        { invoice_id: 'invoice-1', _sum: { amount: sum } },
        { invoice_id: 'invoice-2', _sum: { amount: null } },
      ]);

      // Act
      const totals = await repository.adjustmentTotalsOf([
        'invoice-1',
        'invoice-2',
      ]);

      // Assert
      expect([...totals]).toEqual([
        ['invoice-1', sum],
        ['invoice-2', null],
      ]);
    });
  });

  describe('adjustmentsOf', () => {
    it('reads the adjustment rows of every requested invoice in one query, oldest first', async () => {
      // Act
      await repository.adjustmentsOf(['invoice-1', 'invoice-2']);

      // Assert
      expect(
        prisma.invoice_adjustments.findMany,
      ).toHaveBeenCalledExactlyOnceWith({
        where: { invoice_id: { in: ['invoice-1', 'invoice-2'] } },
        select: { ...INVOICE_ADJUSTMENT_READ_SELECT, invoice_id: true },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      });
    });

    it('answers the rows as the database gives them', async () => {
      // Arrange
      const rows = [{ invoice_id: 'invoice-1' }];
      prisma.invoice_adjustments.findMany.mockResolvedValue(rows);

      // Act
      const result = await repository.adjustmentsOf(['invoice-1']);

      // Assert
      expect(result).toBe(rows);
    });
  });

  describe('adminAccountsOf', () => {
    it('reads the requested admins by id with only the columns that name them', async () => {
      // Act
      await repository.adminAccountsOf(['admin-1', 'admin-2']);

      // Assert
      expect(prisma.users.findMany).toHaveBeenCalledExactlyOnceWith({
        where: { id: { in: ['admin-1', 'admin-2'] } },
        select: ADMIN_ACCOUNT_ROW_SELECT,
      });
    });

    it('answers the rows as the database gives them', async () => {
      // Arrange
      const rows = [{ id: 'admin-1' }];
      prisma.users.findMany.mockResolvedValue(rows);

      // Act
      const result = await repository.adminAccountsOf(['admin-1']);

      // Assert
      expect(result).toBe(rows);
    });
  });
});
