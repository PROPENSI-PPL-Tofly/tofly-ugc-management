import type { CreatorNotifier } from '../email/creator-notifier.js';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { FORMULA, TODAY, day } from './invoice-test-data.js';
import { InvoiceCommandService } from './invoice-command.service.js';
import { RATE_FORMULA_SOURCE } from './rate-formula.js';
import { LAST_SYNC, type LastSyncResult } from './last-sync.js';

/** The error `promise` rejects with, for checking both its class and its body. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return expect.unreachable('the call must be rejected');
}

function adjustmentRow(id: string, amount: string) {
  return {
    id,
    amount: new Prisma.Decimal(amount),
    reason: `Reason ${id}`,
    actor_user_id: 'admin-1',
    created_at: new Date('2026-09-10T02:00:00.000Z'),
  };
}

describe('InvoiceCommandService', () => {
  let service: InvoiceCommandService;

  const prisma = {
    contracts: {
      findUnique: vi.fn(),
    },
    invoices: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
    },
    invoice_adjustments: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    invoice_adjustment_changes: { create: vi.fn() },
    users: { findUnique: vi.fn() },
    audit_logs: { create: vi.fn() },
    $queryRaw: vi.fn(),
    // The transaction client is the same stub, so each test reads what ran inside it.
    $transaction: vi.fn(),
  };
  const formulas = { current: vi.fn() };
  const DONE: LastSyncResult = { status: 'done', notUpdated: [] };
  const lastSync = { beforeFinalize: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    formulas.current.mockResolvedValue(FORMULA);
    lastSync.beforeFinalize.mockResolvedValue(DONE);
    prisma.invoice_adjustments.findMany.mockResolvedValue([]);
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.users.findUnique.mockResolvedValue({
      name: 'Rani',
      email: 'rani@example.com',
      admin_role: 'admin',
    });
    prisma.audit_logs.create.mockResolvedValue({});
    prisma.invoices.updateMany.mockResolvedValue({ count: 1 });
    prisma.$transaction.mockImplementation(
      (work: (tx: typeof prisma) => Promise<unknown>) => work(prisma),
    );

    // Only the database and the formula: the commands need neither the status pipeline nor the
    // payment proofs the reads use, and the module would not compile if they asked for them.
    const module = await Test.createTestingModule({
      providers: [
        InvoiceCommandService,
        { provide: PrismaService, useValue: prisma },
        { provide: RATE_FORMULA_SOURCE, useValue: formulas },
        { provide: LAST_SYNC, useValue: lastSync },
      ],
    }).compile();

    service = module.get(InvoiceCommandService);
  });

  describe('addAdjustment', () => {
    const input = { amount: -1500.5, reason: 'Correction for overpayment' };

    beforeEach(() => {
      prisma.contracts.findUnique.mockResolvedValue({ id: 'contract-1' });
      prisma.invoices.upsert.mockResolvedValue({
        id: 'invoice-1',
        status: 'running',
        version: 6,
      });
      prisma.invoice_adjustments.create.mockResolvedValue(
        adjustmentRow('adj-1', '-1500.50'),
      );
    });

    // PBI-32 AC 11: whatever the invoice pays moved, so a creator who read it before must read again.
    it('moves the version of the running invoice it lands on', async () => {
      const saved = await service.addAdjustment('contract-1', input, 'admin-1');

      expect(prisma.invoices.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          select: { id: true, status: true, snapshot: true, version: true },
        }),
      );
      expect(prisma.invoices.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { id: 'invoice-1', status: 'running', version: 6 },
        data: { version: 7 },
      });
      expect(saved.version).toBe(7);
    });

    // OWASP Top 10:2025 A08 (Software and Data Integrity Failures): one locked transaction.
    it('locks the contract, then saves the adjustment on its running invoice as the actor', async () => {
      const result = await service.addAdjustment(
        'contract-1',
        input,
        'admin-1',
      );

      expect(result).toEqual({
        id: 'adj-1',
        amount: -1500.5,
        reason: 'Reason adj-1',
        actorId: 'admin-1',
        createdAt: '2026-09-10T02:00:00.000Z',
        invoiceStatus: 'accruing',
        version: 7,
      });
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'ReadCommitted',
      });
      expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.invoices.upsert.mock.invocationCallOrder[0],
      );
      expect(prisma.invoices.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { contract_id: 'contract-1' },
          create: { contract_id: 'contract-1' },
          update: {},
        }),
      );
      const [{ data }] = prisma.invoice_adjustments.create.mock.calls[0];
      expect(data).toMatchObject({
        invoice_id: 'invoice-1',
        reason: 'Correction for overpayment',
        actor_user_id: 'admin-1',
      });
      expect(data.amount.toFixed(2)).toBe('-1500.50');
      expect(data).not.toHaveProperty('created_at');
    });

    // OWASP Top 10:2025 A05 (Injection): the contract id reaches the lock as a bound parameter.
    it('locks the contract with its id bound as a parameter, never spliced into the SQL', async () => {
      const id = "contract-1'; DROP TABLE invoices; --";

      await service.addAdjustment(id, input, 'admin-1');

      const [lock] = prisma.$queryRaw.mock.calls[0];
      expect(lock.text).toBe(
        'SELECT id FROM contracts WHERE id = $1::uuid FOR UPDATE',
      );
      expect(lock.values).toEqual([id]);
    });

    it('answers 404 for an unknown contract without opening an invoice', async () => {
      prisma.contracts.findUnique.mockResolvedValue(null);

      const error = await rejection(
        service.addAdjustment('contract-1', input, 'admin-1'),
      );

      expect(error).toBeInstanceOf(NotFoundException);
      expect(error).toMatchObject({ response: { code: 'CONTRACT_NOT_FOUND' } });
      expect(prisma.invoices.upsert).not.toHaveBeenCalled();
    });

    // PBI-28 AC 11: a finalized invoice can still be corrected until the creator acknowledges.
    describe('on a finalized invoice', () => {
      const frozen = {
        id: 'invoice-1',
        status: 'finalized',
        version: 2,
        snapshot: {
          adjustments: [
            {
              id: 'adjustment-0',
              amount: 500,
              reason: 'Bonus event',
              createdAt: '2026-11-01T00:00:00.000Z',
            },
          ],
          rawTotal: 2_500,
          total: 2_500,
          floored: false,
        },
      };

      it('saves it and moves the snapshot, guarded on the invoice still being finalized', async () => {
        prisma.invoices.upsert.mockResolvedValue(frozen);
        prisma.invoices.updateMany.mockResolvedValue({ count: 1 });

        const saved = await service.addAdjustment(
          'contract-1',
          input,
          'admin-1',
        );

        expect(saved.invoiceStatus).toBe('finalized');
        expect(prisma.invoice_adjustments.create).toHaveBeenCalledTimes(1);
        const [update] = prisma.invoices.updateMany.mock.calls[0];
        expect(update.where).toEqual({
          id: 'invoice-1',
          status: 'finalized',
          version: 2,
        });
        expect(update.data.version).toBe(3);
        expect(saved.version).toBe(3);
        expect(update.data.snapshot).toMatchObject({
          rawTotal: 2_500 + saved.amount,
          total: 2_500 + saved.amount,
          floored: false,
        });
        expect(update.data.snapshot.adjustments).toHaveLength(2);
      });

      it('floors the frozen total at zero, as Finalize does', async () => {
        prisma.invoices.upsert.mockResolvedValue({
          ...frozen,
          snapshot: { ...frozen.snapshot, rawTotal: 1_000, total: 1_000 },
        });
        prisma.invoices.updateMany.mockResolvedValue({ count: 1 });

        await service.addAdjustment('contract-1', input, 'admin-1');

        const [update] = prisma.invoices.updateMany.mock.calls[0];
        expect(update.data.snapshot).toMatchObject({ total: 0, floored: true });
      });

      // PBI-23 AC 25: the Finalize line of the activity keeps the total it was frozen at.
      it('moves the total but never the total kept from Finalize', async () => {
        prisma.invoices.upsert.mockResolvedValue({
          ...frozen,
          snapshot: { ...frozen.snapshot, finalizedTotal: 2_500 },
        });
        prisma.invoices.updateMany.mockResolvedValue({ count: 1 });

        const saved = await service.addAdjustment(
          'contract-1',
          input,
          'admin-1',
        );

        const [update] = prisma.invoices.updateMany.mock.calls[0];
        expect(update.data.snapshot).toMatchObject({
          total: 2_500 + saved.amount,
          finalizedTotal: 2_500,
        });
      });

      it('refuses when the invoice moved on before the snapshot was written', async () => {
        prisma.invoices.upsert.mockResolvedValue(frozen);
        prisma.invoices.updateMany.mockResolvedValue({ count: 0 });

        const error = await rejection(
          service.addAdjustment('contract-1', input, 'admin-1'),
        );

        expect(error).toBeInstanceOf(ConflictException);
        expect(error).toMatchObject({
          response: { code: 'INVOICE_FINALIZED' },
        });
      });
    });

    // OWASP Top 10:2025 A06 (Insecure Design): the State Pattern blocks writes once the creator
    // has acknowledged the invoice.
    it.each(['creator_acked', 'payment_uploaded', 'paid'])(
      'rejects an adjustment on a %s invoice without saving it',
      async (status) => {
        prisma.invoices.upsert.mockResolvedValue({ id: 'invoice-1', status });

        const error = await rejection(
          service.addAdjustment('contract-1', input, 'admin-1'),
        );

        expect(error).toBeInstanceOf(ConflictException);
        expect(error).toMatchObject({
          response: { code: 'INVOICE_ALREADY_ACKNOWLEDGED' },
        });
        expect(prisma.invoice_adjustments.create).not.toHaveBeenCalled();
      },
    );
  });

  describe('finalize', () => {
    /** Its Instagram link measured at 0 views: a number, so the bonus does not wait. */
    const measuredLink = {
      platform: 'instagram',
      views: 0,
      likes: null,
      comments: null,
      shares: null,
      data_state: 'synced',
      last_synced_at: null,
      manual_at: null,
    };
    const measured = {
      id: 'measured',
      contract_id: 'contract-1',
      name: 'Evg_1',
      type: 'evergreen',
      status: 'link_submitted',
      deadline: day(-2),
      video_submitted_at: day(-2),
      content_links: [measuredLink],
      contracts: {
        creators: {
          social_accounts: [
            {
              platform: 'instagram',
              is_connected: true,
              platform_user_id: 'ig-1',
            },
          ],
        },
      },
    };

    /** An ended contract whose one video was on time and measured, so nothing waits for data. */
    function endedContract(overrides: Record<string, unknown> = {}) {
      return {
        id: 'contract-1',
        start_date: day(-30),
        end_date: day(-1),
        content_quota: 1,
        fixed_rate: new Prisma.Decimal('1000000'),
        creators: {
          id: 'creator-1',
          first_name: 'Rangga',
          middle_name: null,
          last_name: 'Pratama',
        },
        contents: [measured],
        ...overrides,
      };
    }

    beforeEach(() => {
      prisma.contracts.findUnique.mockResolvedValue(endedContract());
      prisma.invoices.upsert.mockResolvedValue({
        id: 'invoice-1',
        status: 'running',
        version: 0,
      });
      prisma.invoice_adjustments.findMany.mockResolvedValue([
        adjustmentRow('adj-1', '25000'),
        adjustmentRow('adj-2', '-0.50'),
      ]);
      prisma.invoices.updateMany.mockResolvedValue({ count: 1 });
    });

    // PBI-11 (11.2, AC 1): a finalized invoice emails the creator to check it, once it is saved.
    it('tells the creator the invoice waits for their check, once it is saved', async () => {
      const notifier = {
        invoiceFinalized: vi
          .fn<CreatorNotifier['invoiceFinalized']>()
          .mockResolvedValue(),
      };
      notifier.invoiceFinalized.mockImplementation(async () => {
        expect(prisma.invoices.updateMany).toHaveBeenCalled();
      });

      await new InvoiceCommandService(
        prisma as unknown as ConstructorParameters<
          typeof InvoiceCommandService
        >[0],
        formulas,
        lastSync,
        undefined,
        notifier,
      ).finalize('contract-1', 'admin-9', TODAY);

      expect(notifier.invoiceFinalized).toHaveBeenCalledExactlyOnceWith({
        contractId: 'contract-1',
      });
    });

    it('tells nobody when another Admin finalized it first', async () => {
      const notifier = {
        invoiceFinalized: vi
          .fn<CreatorNotifier['invoiceFinalized']>()
          .mockResolvedValue(),
      };
      prisma.invoices.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        new InvoiceCommandService(
          prisma as unknown as ConstructorParameters<
            typeof InvoiceCommandService
          >[0],
          formulas,
          lastSync,
          undefined,
          notifier,
        ).finalize('contract-1', 'admin-9', TODAY),
      ).rejects.toThrow();
      expect(notifier.invoiceFinalized).not.toHaveBeenCalled();
    });

    // OWASP Top 10:2025 A08 (Software and Data Integrity Failures): the snapshot is the calculator's
    // breakdown plus every adjustment, saved in the same locked transaction as the status change.
    it('saves the calculated breakdown, the adjustments and the totals as the snapshot', async () => {
      const result = await service.finalize('contract-1', 'admin-9', TODAY);

      // PBI-32 AC 11: the version is read with the row, so Finalize claims the next one.
      expect(prisma.invoices.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          select: { id: true, status: true, version: true },
        }),
      );

      expect(result).toMatchObject({
        invoiceStatus: 'finalized',
        adjustments: [
          { id: 'adj-1', amount: 25_000, actorId: 'admin-1' },
          { id: 'adj-2', amount: -0.5, actorId: 'admin-1' },
        ],
        snapshot: {
          fixedRate: { amount: 1_000_000, status: 'calculated' },
          additionalContent: { amount: 0, status: 'calculated' },
          performanceBonus: { amount: 0, status: 'calculated' },
          penalty: { amount: 0, status: 'calculated' },
          rawTotal: 1_024_999.5,
          total: 1_024_999.5,
          finalizedTotal: 1_024_999.5,
          floored: false,
          finalizedAt: expect.any(String),
        },
      });
      expect(result.snapshot.adjustments).toEqual(result.adjustments);
      expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.contracts.findUnique.mock.invocationCallOrder[1],
      );
      expect(prisma.invoice_adjustments.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { invoice_id: 'invoice-1' } }),
      );
      expect(prisma.invoices.updateMany).toHaveBeenCalledWith({
        where: { id: 'invoice-1', status: 'running', version: 0 },
        data: {
          status: 'finalized',
          version: 1,
          snapshot: result.snapshot,
          finalized_at: new Date(result.snapshot.finalizedAt),
          // Who finalized, from the session (13.1: every move keeps its actor).
          finalized_by: 'admin-9',
        },
      });
    });

    // PBI-23 AC 25: finalizedAt is taken before the last sync (up to 20 s), the adjustments are read
    // after the lock, so only the frozen total itself can say what Finalize froze.
    // PBI-32 AC 11: the frozen amount is new, so the version the creator acknowledges moves too.
    it('moves the version with the status, guarded on the version it read', async () => {
      prisma.invoices.upsert.mockResolvedValue({
        id: 'invoice-1',
        status: 'running',
        version: 3,
      });

      await service.finalize('contract-1', 'admin-9', TODAY);

      const [{ where, data }] = prisma.invoices.updateMany.mock.calls[0];
      expect(where).toEqual({ id: 'invoice-1', status: 'running', version: 3 });
      expect(data.version).toBe(4);
    });

    it('keeps an adjustment saved during the last sync in the total kept from Finalize', async () => {
      prisma.invoice_adjustments.findMany.mockResolvedValue([
        adjustmentRow('before', '10000'),
        {
          ...adjustmentRow('during-sync', '50000'),
          created_at: new Date(TODAY.getTime() + 5_000),
        },
      ]);

      const { snapshot } = await service.finalize(
        'contract-1',
        'admin-9',
        TODAY,
      );

      expect(snapshot).toMatchObject({
        total: 1_060_000,
        finalizedTotal: 1_060_000,
      });
    });

    it('keeps zero as the total from Finalize when the adjustments take it below zero', async () => {
      prisma.invoice_adjustments.findMany.mockResolvedValue([
        adjustmentRow('large-cut', '-2000000'),
      ]);

      const { snapshot } = await service.finalize(
        'contract-1',
        'admin-9',
        TODAY,
      );

      expect(snapshot).toMatchObject({
        total: 0,
        floored: true,
        finalizedTotal: 0,
      });
    });

    // OWASP A06:2025 Insecure Design: the platforms are asked before the contract is locked, so a
    // slow platform never holds the lock every command on the contract queues on (AC 7).
    it('runs the last sync for the contract once, before its transaction and lock', async () => {
      let lockedDuringSync = true;
      lastSync.beforeFinalize.mockImplementation(async () => {
        lockedDuringSync =
          prisma.$transaction.mock.calls.length > 0 ||
          prisma.$queryRaw.mock.calls.length > 0;
        return DONE;
      });

      await service.finalize('contract-1', 'admin-9', TODAY);

      expect(lastSync.beforeFinalize).toHaveBeenCalledTimes(1);
      expect(lastSync.beforeFinalize).toHaveBeenCalledWith('contract-1');
      expect(lockedDuringSync).toBe(false);
    });

    // OWASP A10:2025 Mishandling of Exceptional Conditions: AC 8, a sync that failed or ran out of
    // time leaves Finalize to freeze the numbers already stored.
    it.each(['failed', 'timed_out'] as const)(
      'still finalizes with the stored numbers when the last sync %s',
      async (status) => {
        lastSync.beforeFinalize.mockResolvedValue({ status, notUpdated: null });

        const result = await service.finalize('contract-1', 'admin-9', TODAY);

        expect(result.invoiceStatus).toBe('finalized');
        expect(prisma.invoices.updateMany).toHaveBeenCalledTimes(1);
      },
    );

    const linkRow = {
      content_id: 'measured',
      content_name: 'Evg_1',
      platform: 'tiktok',
      views: 12_400,
      likes: 830,
      comments: 0,
      shares: null,
      data_state: 'sync_failed',
      last_synced_at: new Date('2026-10-30T19:00:00.000Z'),
      manual_at: null,
    };
    const frozenLink = {
      contentId: 'measured',
      contentName: 'Evg_1',
      platform: 'tiktok',
      views: 12_400,
      likes: 830,
      comments: 0,
      shares: null,
      source: 'synced',
      state: 'sync_failed',
      lastSyncedAt: '2026-10-30T19:00:00.000Z',
    };

    /** The lock answers nothing; the share-locked read of the links answers `rows`. */
    function linksRead(rows: unknown[]) {
      prisma.$queryRaw.mockImplementation(async (query: Prisma.Sql) =>
        query.text.includes('FOR SHARE') ? rows : [],
      );
    }

    // OWASP A08:2025 Software or Data Integrity Failures: AC 10, every delivered link's numbers are
    // frozen with the invoice, read under the contract lock in the transaction that saves it.
    it('freezes each delivered link in the snapshot, read after the contract lock and before the contract', async () => {
      linksRead([linkRow]);

      const result = await service.finalize('contract-1', 'admin-9', TODAY);

      expect(result.snapshot.performanceLinks).toEqual([frozenLink]);
      const [lock, links] = prisma.$queryRaw.mock.calls.map(([query]) => query);
      expect(lock.text).toContain('FROM contracts');
      expect(links.text).toContain('FOR SHARE OF l');
      expect(links.values).toEqual(['contract-1']);
      expect(prisma.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
        prisma.contracts.findUnique.mock.invocationCallOrder[1],
      );
      expect(prisma.invoices.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            snapshot: expect.objectContaining({
              performanceLinks: [frozenLink],
            }),
          }),
        }),
      );
    });

    describe('the links the last sync did not update (AC 8)', () => {
      const instagramRow = {
        ...linkRow,
        content_id: 'second',
        content_name: 'Evg_2',
        platform: 'instagram',
        data_state: 'synced',
      };
      const tiktokReport = {
        contentId: 'measured',
        contentName: 'Evg_1',
        platform: 'tiktok',
        state: 'sync_failed',
      };

      beforeEach(() => linksRead([linkRow, instagramRow]));

      it('names each link the sync left as it was, with its content, platform and state as frozen', async () => {
        lastSync.beforeFinalize.mockResolvedValue({
          status: 'done',
          notUpdated: [{ contentId: 'measured', platform: 'tiktok' }],
        });

        const result = await service.finalize('contract-1', 'admin-9', TODAY);

        expect(result.lastSync).toEqual({
          status: 'done',
          notUpdated: [tiktokReport],
        });
      });

      // OWASP A01:2025 Broken Access Control: the answer names only this contract's links, even if
      // the sync's list held a content or platform that is not one of them.
      it("names only this contract's delivered links, whatever else the sync's list holds", async () => {
        lastSync.beforeFinalize.mockResolvedValue({
          status: 'done',
          notUpdated: [
            { contentId: 'another-contracts-content', platform: 'tiktok' },
            { contentId: 'measured', platform: 'instagram' },
          ],
        });

        const result = await service.finalize('contract-1', 'admin-9', TODAY);

        expect(result.lastSync.notUpdated).toEqual([]);
      });

      it.each(['failed', 'timed_out'] as const)(
        'names every delivered link when the sync %s, since none can be vouched for',
        async (status) => {
          lastSync.beforeFinalize.mockResolvedValue({
            status,
            notUpdated: null,
          });

          const result = await service.finalize('contract-1', 'admin-9', TODAY);

          expect(result.lastSync).toEqual({
            status,
            notUpdated: [
              tiktokReport,
              {
                contentId: 'second',
                contentName: 'Evg_2',
                platform: 'instagram',
                state: 'synced',
              },
            ],
          });
        },
      );

      it('keeps the outcome out of the frozen snapshot', async () => {
        const result = await service.finalize('contract-1', 'admin-9', TODAY);

        expect(result.lastSync).toEqual({ status: 'done', notUpdated: [] });
        expect(result.snapshot).not.toHaveProperty('lastSync');
      });
    });

    it('freezes an empty list for a contract with no delivered link', async () => {
      const result = await service.finalize('contract-1', 'admin-9', TODAY);

      expect(result.snapshot.performanceLinks).toEqual([]);
    });

    // OWASP Top 10:2025 A05 (Injection): the contract id reaches the lock as a bound parameter.
    it('locks the contract with its id bound as a parameter, never spliced into the SQL', async () => {
      const id = "contract-1'; DROP TABLE invoices; --";

      await service.finalize(id, 'admin-9', TODAY);

      const [lock] = prisma.$queryRaw.mock.calls[0];
      expect(lock.text).toBe(
        'SELECT id FROM contracts WHERE id = $1::uuid FOR UPDATE',
      );
      expect(lock.values).toEqual([id]);
    });

    // OWASP Top 10:2025 A08 (Software and Data Integrity Failures): the rules the totals were
    // worked out with are saved with them, so a later formula change cannot be shown beside them.
    it('saves the formula the breakdown was calculated with in the snapshot', async () => {
      const { snapshot } = await service.finalize(
        'contract-1',
        'admin-9',
        TODAY,
      );

      expect(snapshot.formula).toEqual(FORMULA);
      expect(prisma.invoices.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            snapshot: expect.objectContaining({ formula: FORMULA }),
          }),
        }),
      );
    });

    // The instant the breakdown is calculated as of is the instant the invoice is finalized at,
    // to the millisecond: the controller passes the request time, not a day.
    it('stamps the snapshot and the row with the instant the breakdown was calculated as of', async () => {
      const at = new Date('2026-09-18T09:41:27.123Z');

      const { snapshot } = await service.finalize('contract-1', 'admin-9', at);

      expect(snapshot.finalizedAt).toBe('2026-09-18T09:41:27.123Z');
      expect(prisma.invoices.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ finalized_at: at }),
        }),
      );
    });

    it('floors the snapshot total at zero when adjustments outweigh the pay', async () => {
      prisma.invoice_adjustments.findMany.mockResolvedValue([
        adjustmentRow('adj-1', '-1500000'),
      ]);

      const { snapshot } = await service.finalize(
        'contract-1',
        'admin-9',
        TODAY,
      );

      expect(snapshot).toMatchObject({
        rawTotal: -500_000,
        total: 0,
        floored: true,
      });
    });

    it('answers 404 for an unknown contract', async () => {
      prisma.contracts.findUnique.mockResolvedValue(null);

      const error = await rejection(
        service.finalize('contract-1', 'admin-9', TODAY),
      );

      expect(error).toBeInstanceOf(NotFoundException);
      expect(prisma.invoices.upsert).not.toHaveBeenCalled();
    });

    // OWASP Top 10:2025 A06 (Insecure Design): finalize waits for the day after the end date in Jakarta.
    it('refuses a contract whose last day is today in Jakarta', async () => {
      prisma.contracts.findUnique.mockResolvedValue(
        endedContract({ end_date: day(0) }),
      );

      const error = await rejection(
        service.finalize('contract-1', 'admin-9', TODAY),
      );

      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({
        response: {
          code: 'CONTRACT_NOT_ENDED',
          message: 'Kontrak belum berakhir',
        },
      });
      expect(prisma.invoices.upsert).not.toHaveBeenCalled();
    });

    // PBI-37: an early end moves end_date to the last day (the original end is kept apart), so
    // the gate opens the day after it, as for any contract.
    it('finalizes a contract that ended early once the day after its last day has begun', async () => {
      prisma.contracts.findUnique.mockResolvedValue(
        endedContract({ end_date: day(-1), original_end_date: day(30) }),
      );

      const result = await service.finalize('contract-1', 'admin-9', TODAY);

      expect(result.invoiceStatus).toBe('finalized');
      expect(prisma.invoices.updateMany).toHaveBeenCalled();
    });

    // OWASP Top 10:2025 A06 (Insecure Design): an early end waits for the day after the revocation.
    // A refused Finalize must change nothing: a sync it ran first would move links' states.
    it('asks no platform for a contract that has not ended', async () => {
      prisma.contracts.findUnique.mockResolvedValue(
        endedContract({ end_date: day(0) }),
      );

      const error = await rejection(
        service.finalize('contract-1', 'admin-9', TODAY),
      );

      expect(error).toMatchObject({ response: { code: 'CONTRACT_NOT_ENDED' } });
      expect(lastSync.beforeFinalize).not.toHaveBeenCalled();
    });

    it('asks no platform for an invoice already finalized', async () => {
      prisma.contracts.findUnique.mockResolvedValue(
        endedContract({ invoice: { status: 'finalized' } }),
      );

      const error = await rejection(
        service.finalize('contract-1', 'admin-9', TODAY),
      );

      expect(error).toMatchObject({ response: { code: 'INVOICE_FINALIZED' } });
      expect(lastSync.beforeFinalize).not.toHaveBeenCalled();
    });

    it('answers 404 when the contract goes before the lock is taken', async () => {
      prisma.contracts.findUnique
        .mockResolvedValueOnce(endedContract())
        .mockResolvedValueOnce(null);

      const error = await rejection(
        service.finalize('contract-1', 'admin-9', TODAY),
      );

      expect(error).toMatchObject({ response: { code: 'CONTRACT_NOT_FOUND' } });
    });

    it('answers 404 for an unknown contract before asking any platform', async () => {
      prisma.contracts.findUnique.mockResolvedValue(null);

      await rejection(service.finalize('contract-1', 'admin-9', TODAY));

      expect(lastSync.beforeFinalize).not.toHaveBeenCalled();
    });

    it('refuses a contract ended early whose last day is today in Jakarta', async () => {
      prisma.contracts.findUnique.mockResolvedValue(
        endedContract({ end_date: day(0), original_end_date: day(30) }),
      );

      const error = await rejection(
        service.finalize('contract-1', 'admin-9', TODAY),
      );

      expect(error).toMatchObject({ response: { code: 'CONTRACT_NOT_ENDED' } });
      expect(prisma.invoices.upsert).not.toHaveBeenCalled();
    });

    it('refuses a second finalize through the finalized state', async () => {
      prisma.invoices.upsert.mockResolvedValue({
        id: 'invoice-1',
        status: 'finalized',
      });

      const error = await rejection(
        service.finalize('contract-1', 'admin-9', TODAY),
      );

      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({ response: { code: 'INVOICE_FINALIZED' } });
      expect(prisma.invoices.updateMany).not.toHaveBeenCalled();
    });

    it('refuses to finalize while a fee or penalty is waiting for a formula', async () => {
      formulas.current.mockResolvedValue(null);

      const error = await rejection(
        service.finalize('contract-1', 'admin-9', TODAY, {
          acceptPendingBonus: true,
        }),
      );

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({
        response: { code: 'INVOICE_DATA_INCOMPLETE' },
      });
      expect(prisma.invoices.updateMany).not.toHaveBeenCalled();
    });

    describe('a performance bonus still waiting for data', () => {
      const unmeasured = {
        ...measured,
        id: 'unmeasured',
        content_links: [
          { ...measuredLink, views: null, data_state: 'sync_failed' },
        ],
      };

      beforeEach(() => {
        prisma.contracts.findUnique.mockResolvedValue(
          endedContract({ contents: [unmeasured] }),
        );
      });

      // OWASP Top 10:2025 A06 (Insecure Design): the admin is told before the bonus is frozen.
      it('refuses to finalize until the admin accepts freezing it', async () => {
        const error = await rejection(
          service.finalize('contract-1', 'admin-9', TODAY),
        );

        expect(error).toBeInstanceOf(UnprocessableEntityException);
        expect(error).toMatchObject({
          response: { code: 'INVOICE_BONUS_PENDING' },
        });
        expect(prisma.invoices.updateMany).not.toHaveBeenCalled();
      });

      // AC 9: both answers list the waiting link, and the frozen invoice keeps it as an Rp0 no_data line.
      it('lists the waiting links in the refusal and once frozen anyway, and freezes each as no_data', async () => {
        const refused = await rejection(
          service.finalize('contract-1', 'admin-9', TODAY),
        );
        const frozen = await service.finalize('contract-1', 'admin-9', TODAY, {
          acceptPendingBonus: true,
        });

        const waiting = [
          {
            contentId: 'unmeasured',
            contentName: 'Evg_1',
            platform: 'instagram',
            metric: 'views',
            state: 'sync_failed',
          },
        ];
        expect(refused).toMatchObject({
          response: { bonusDataGaps: { available: true, waiting } },
        });
        expect(frozen.bonusDataGaps).toMatchObject({
          available: true,
          waiting,
        });
        expect(frozen.snapshot).not.toHaveProperty('bonusDataGaps');
        expect(frozen.snapshot.performanceBonus.lines).toEqual([
          expect.objectContaining({
            contentId: 'unmeasured',
            amount: 0,
            basis: expect.objectContaining({
              status: 'no_data',
              state: 'sync_failed',
            }),
          }),
        ]);
      });

      // OWASP Top 10:2025 A08 (Software and Data Integrity Failures): the snapshot says the bonus
      // was frozen before its data was complete, so the final amount stays traceable.
      it('freezes it at what was measured once accepted, and marks the snapshot so', async () => {
        const { snapshot } = await service.finalize(
          'contract-1',
          'admin-9',
          TODAY,
          {
            acceptPendingBonus: true,
          },
        );

        expect(snapshot).toMatchObject({
          performanceBonus: { amount: 0, status: 'calculated' },
          performanceBonusPending: true,
          rawTotal: 1_024_999.5,
          total: 1_024_999.5,
        });
        expect(prisma.invoices.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              snapshot: expect.objectContaining({
                performanceBonusPending: true,
              }),
            }),
          }),
        );
      });
    });

    it('marks a snapshot whose bonus had all its data as not pending', async () => {
      const { snapshot } = await service.finalize(
        'contract-1',
        'admin-9',
        TODAY,
      );

      expect(snapshot.performanceBonusPending).toBe(false);
    });

    // OWASP Top 10:2025 A10 (Mishandling of Exceptional Conditions): a lost race is a conflict.
    it('refuses when the running invoice was finalized by another request first', async () => {
      prisma.invoices.updateMany.mockResolvedValue({ count: 0 });

      const error = await rejection(
        service.finalize('contract-1', 'admin-9', TODAY),
      );

      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({ response: { code: 'INVOICE_FINALIZED' } });
    });

    // PBI-23 (SCRUM-295): "Invoice & Pembayaran" in Log Aktivitas (OWASP A09:2025).
    describe('Log Aktivitas', () => {
      it('records the status change and the frozen total, by the admin, after the invoice moved', async () => {
        await service.finalize('contract-1', 'admin-9', TODAY);

        expect(prisma.users.findUnique).toHaveBeenCalledWith({
          where: { id: 'admin-9' },
          select: { name: true, email: true, admin_role: true },
        });
        expect(prisma.audit_logs.create).toHaveBeenCalledExactlyOnceWith({
          data: {
            actor_user_id: 'admin-9',
            actor_name: 'Rani',
            actor_role: 'admin',
            category: 'invoice_pembayaran',
            action: 'invoice_finalized',
            target_type: 'invoice',
            target_id: 'invoice-1',
            target_label: 'Invoice Rangga Pratama',
            creator_id: 'creator-1',
            old_values: { status: 'running' },
            new_values: { status: 'finalized', total: 1_024_999.5 },
            note: null,
          },
        });
        expect(
          prisma.audit_logs.create.mock.invocationCallOrder[0],
        ).toBeGreaterThan(
          prisma.invoices.updateMany.mock.invocationCallOrder[0],
        );
      });

      it('records nothing when another request finalized it first', async () => {
        prisma.invoices.updateMany.mockResolvedValue({ count: 0 });

        await rejection(service.finalize('contract-1', 'admin-9', TODAY));

        expect(prisma.audit_logs.create).not.toHaveBeenCalled();
      });

      it('fails the finalize when its entry cannot be written, so the invoice rolls back', async () => {
        const failure = new Error('log failed');
        prisma.audit_logs.create.mockRejectedValue(failure);

        await expect(
          service.finalize('contract-1', 'admin-9', TODAY),
        ).rejects.toBe(failure);
      });
    });
  });

  // PBI-32 (32.1): one penalty or bonus line of a Final invoice corrected, removed or reverted
  // in place on its snapshot, under the contract lock (OWASP A08), with its Log Aktivitas entry.
  describe('correcting a frozen line', () => {
    const NOW = new Date('2026-11-21T04:30:00.000Z');
    const PENALTY = {
      component: 'penalty',
      contentId: 'content-late',
    } as const;
    const BONUS = {
      component: 'performanceBonus',
      contentId: 'content-viral',
      platform: 'tiktok',
    } as const;
    const REMOVE = { amount: 0, reason: 'Hapus' };

    /** Fixed rate 1.000.000 + bonus 50.000 − penalty 30.000 = 1.020.000. */
    function frozen() {
      return {
        fixedRate: { amount: 1_000_000, status: 'calculated', lines: [] },
        additionalContent: { amount: 0, status: 'calculated', lines: [] },
        performanceBonus: {
          amount: 50_000,
          status: 'calculated',
          lines: [
            {
              contentId: 'content-viral',
              contentName: 'Unboxing',
              amount: 50_000,
              basis: {
                platform: 'tiktok',
                metric: 'views',
                value: 9_000,
                tier: 1,
              },
            },
          ],
        },
        penalty: {
          amount: 30_000,
          status: 'calculated',
          lines: [
            {
              contentId: 'content-late',
              contentName: 'Review Serum',
              amount: 30_000,
              basis: {
                daysLate: 3,
                chargedDays: 3,
                perDay: 10_000,
                handedIn: 'yes',
              },
            },
          ],
        },
        adjustments: [],
        rawTotal: 1_020_000,
        total: 1_020_000,
        floored: false,
        finalizedAt: '2026-11-20T03:00:00.000Z',
        finalizedTotal: 1_020_000,
      };
    }

    function invoiceRow(status = 'finalized', snapshot: unknown = frozen()) {
      return {
        id: 'invoice-1',
        status,
        version: 4,
        snapshot,
        contracts: {
          creators: {
            id: 'creator-1',
            first_name: 'Rangga',
            middle_name: null,
            last_name: 'Pratama',
          },
        },
      };
    }

    beforeEach(() => {
      prisma.invoices.findUnique.mockResolvedValue(invoiceRow());
      prisma.invoices.updateMany.mockResolvedValue({ count: 1 });
      prisma.contracts.findUnique.mockResolvedValue({ id: 'contract-1' });
    });

    // AC 8: a correction queued behind another on the contract lock is dated when it lands, so
    // Aktivitas lists the two in the order they changed the invoice.
    it('dates the correction after the contract lock is held, not when the request arrived', async () => {
      const arrived = new Date('2026-11-30T05:00:00.000Z');
      const landed = new Date('2026-11-30T05:00:03.000Z');
      vi.useFakeTimers({ toFake: ['Date'], now: arrived });
      prisma.$queryRaw.mockImplementation(async () => {
        vi.setSystemTime(landed);
        return [];
      });

      try {
        const result = await service.correctLine(
          'contract-1',
          PENALTY,
          { amount: 10_000, reason: 'Telat karena sakit' },
          'admin-9',
        );

        expect(result.line.correction?.correctedAt).toBe(landed.toISOString());
      } finally {
        vi.useRealTimers();
      }
    });

    it('locks the contract, then saves the corrected line and the moved total on the Final invoice (AC 2, 5, 9)', async () => {
      const result = await service.correctLine(
        'contract-1',
        PENALTY,
        { amount: 10_000, reason: 'Telat karena sakit' },
        'admin-9',
        NOW,
      );

      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'ReadCommitted',
      });
      expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.invoices.findUnique.mock.invocationCallOrder[0],
      );
      expect(prisma.invoices.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { contract_id: 'contract-1' } }),
      );
      // Still Final: only the snapshot moves, and only while nobody has acknowledged it.
      const [{ where, data }] = prisma.invoices.updateMany.mock.calls[0];
      // The version moves with it, so a creator who read the old line is told to read again.
      expect(where).toEqual({
        id: 'invoice-1',
        status: 'finalized',
        version: 4,
      });
      expect(Object.keys(data).sort()).toEqual(['snapshot', 'version']);
      expect(data.version).toBe(5);
      expect(result.version).toBe(5);
      expect(data.snapshot.penalty.amount).toBe(10_000);
      expect(data.snapshot.total).toBe(1_040_000);
      expect(data.snapshot.finalizedTotal).toBe(1_020_000);

      expect(result.invoiceStatus).toBe('finalized');
      expect(result.snapshot).toEqual(data.snapshot);
      expect(result.line).toMatchObject({
        contentId: 'content-late',
        amount: 10_000,
        correction: {
          systemAmount: 30_000,
          reason: 'Telat karena sakit',
          actorId: 'admin-9',
          correctedAt: NOW.toISOString(),
        },
      });
    });

    it('corrects one platform of a bonus line', async () => {
      const result = await service.correctLine(
        'contract-1',
        BONUS,
        { amount: 0, reason: 'Hapus dari Bonus' },
        'admin-9',
        NOW,
      );

      expect(result.snapshot.performanceBonus.amount).toBe(0);
      expect(result.snapshot.total).toBe(970_000);
    });

    it('records who corrected which line, the old and new amounts and totals, and the reason (AC 8)', async () => {
      await service.correctLine(
        'contract-1',
        BONUS,
        { amount: 20_000, reason: 'Views tidak wajar' },
        'admin-9',
        NOW,
      );

      expect(prisma.audit_logs.create).toHaveBeenCalledExactlyOnceWith({
        data: {
          actor_user_id: 'admin-9',
          actor_name: 'Rani',
          actor_role: 'admin',
          category: 'invoice_pembayaran',
          action: 'invoice_line_corrected',
          target_type: 'invoice',
          target_id: 'invoice-1',
          target_label: 'Invoice Rangga Pratama',
          creator_id: 'creator-1',
          old_values: { total: 1_020_000, amount: 50_000 },
          new_values: { total: 990_000, amount: 20_000 },
          note: 'Bonus Performa "Unboxing" (TikTok): Views tidak wajar',
        },
      });
      expect(
        prisma.audit_logs.create.mock.invocationCallOrder[0],
      ).toBeGreaterThan(prisma.invoices.updateMany.mock.invocationCallOrder[0]);
    });

    it('names an Instagram bonus line by its platform too', async () => {
      const snapshot = frozen();
      snapshot.performanceBonus.lines[0].basis.platform = 'instagram';
      prisma.invoices.findUnique.mockResolvedValue(
        invoiceRow('finalized', snapshot),
      );

      await service.correctLine(
        'contract-1',
        { ...BONUS, platform: 'instagram' },
        { amount: 0, reason: 'Hapus' },
        'admin-9',
        NOW,
      );

      expect(prisma.audit_logs.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          note: 'Bonus Performa "Unboxing" (Instagram): Hapus',
        }),
      });
    });

    it('reverts a corrected line to its system amount and logs it (AC 4, 8)', async () => {
      const corrected = await service.correctLine(
        'contract-1',
        PENALTY,
        { amount: 0, reason: 'Hapus dari Penalti' },
        'admin-9',
        NOW,
      );
      prisma.invoices.findUnique.mockResolvedValue(
        invoiceRow('finalized', corrected.snapshot),
      );
      prisma.audit_logs.create.mockClear();

      const result = await service.revertLine(
        'contract-1',
        PENALTY,
        'admin-9',
        NOW,
      );

      expect(result.line.amount).toBe(30_000);
      expect(result.line).not.toHaveProperty('correction');
      expect(result.snapshot.total).toBe(1_020_000);
      expect(prisma.audit_logs.create).toHaveBeenCalledExactlyOnceWith({
        data: expect.objectContaining({
          action: 'invoice_line_corrected',
          old_values: { total: 1_050_000, amount: 0 },
          new_values: { total: 1_020_000, amount: 30_000 },
          note: 'Penalti "Review Serum": dikembalikan ke hitungan sistem',
        }),
      });
    });

    it('stamps the correction and the revert with the current moment when none is given', async () => {
      const before = Date.now();
      const corrected = await service.correctLine(
        'contract-1',
        PENALTY,
        REMOVE,
        'admin-9',
      );
      prisma.invoices.findUnique.mockResolvedValue(
        invoiceRow('finalized', corrected.snapshot),
      );
      const reverted = await service.revertLine(
        'contract-1',
        PENALTY,
        'admin-9',
      );

      for (const at of [
        corrected.line.correction?.correctedAt,
        reverted.line.corrections?.at(-1)?.at,
      ]) {
        expect(Date.parse(at ?? '')).toBeGreaterThanOrEqual(before);
        expect(Date.parse(at ?? '')).toBeLessThanOrEqual(Date.now());
      }
    });

    // AC 12: once the creator has acknowledged, every correction is refused with a 409.
    it.each([
      ['creator_acked', 'INVOICE_ALREADY_ACKNOWLEDGED'],
      ['payment_uploaded', 'INVOICE_ALREADY_ACKNOWLEDGED'],
      ['paid', 'INVOICE_ALREADY_ACKNOWLEDGED'],
      ['running', 'INVOICE_NOT_FINALIZED'],
      ['cancelled', 'INVOICE_CANCELLED'],
    ])(
      'refuses a %s invoice with %s and writes nothing',
      async (status, code) => {
        prisma.invoices.findUnique.mockResolvedValue(invoiceRow(status));

        for (const attempt of [
          service.correctLine('contract-1', PENALTY, REMOVE, 'admin-9', NOW),
          service.revertLine('contract-1', PENALTY, 'admin-9', NOW),
        ]) {
          const error = await rejection(attempt);
          expect(error).toBeInstanceOf(ConflictException);
          expect((error as ConflictException).getResponse()).toMatchObject({
            code,
          });
        }
        expect(prisma.invoices.updateMany).not.toHaveBeenCalled();
        expect(prisma.audit_logs.create).not.toHaveBeenCalled();
      },
    );

    it('refuses with 409 when the creator acknowledged between the read and the write', async () => {
      prisma.invoices.updateMany.mockResolvedValue({ count: 0 });

      const error = await rejection(
        service.correctLine('contract-1', PENALTY, REMOVE, 'admin-9', NOW),
      );

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        code: 'INVOICE_ALREADY_ACKNOWLEDGED',
        message: 'Invoice sudah di-acknowledge',
      });
      expect(prisma.audit_logs.create).not.toHaveBeenCalled();
    });

    it('treats a contract with no invoice row yet as a running invoice', async () => {
      prisma.invoices.findUnique.mockResolvedValue(null);

      const error = await rejection(
        service.revertLine('contract-1', PENALTY, 'admin-9', NOW),
      );

      expect((error as ConflictException).getResponse()).toEqual({
        code: 'INVOICE_NOT_FINALIZED',
        message: 'Invoice belum difinalisasi',
      });
    });

    it('answers 404 for a contract that does not exist', async () => {
      prisma.invoices.findUnique.mockResolvedValue(null);
      prisma.contracts.findUnique.mockResolvedValue(null);

      const error = await rejection(
        service.correctLine('contract-x', PENALTY, REMOVE, 'admin-9', NOW),
      );

      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getResponse()).toEqual({
        code: 'CONTRACT_NOT_FOUND',
        message: 'Kontrak tidak ditemukan',
      });
    });

    it('answers 404 for a line the snapshot does not hold, writing nothing', async () => {
      const error = await rejection(
        service.correctLine(
          'contract-1',
          { component: 'penalty', contentId: 'content-viral' },
          REMOVE,
          'admin-9',
          NOW,
        ),
      );

      expect(error).toBeInstanceOf(NotFoundException);
      expect(prisma.invoices.updateMany).not.toHaveBeenCalled();
    });

    // OWASP A08: a Final invoice whose snapshot cannot be read is never rebuilt from a guess.
    it('refuses a Final invoice whose snapshot is not a whole breakdown', async () => {
      prisma.invoices.findUnique.mockResolvedValue(
        invoiceRow('finalized', { total: 5 }),
      );

      const error = await rejection(
        service.correctLine('contract-1', PENALTY, REMOVE, 'admin-9', NOW),
      );

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        code: 'INVOICE_SNAPSHOT_UNREADABLE',
        message: 'Rincian invoice tidak dapat dibaca',
      });
      expect(prisma.invoices.updateMany).not.toHaveBeenCalled();
    });

    it('fails the correction when its entry cannot be written, so the snapshot rolls back', async () => {
      const failure = new Error('log failed');
      prisma.audit_logs.create.mockRejectedValue(failure);

      await expect(
        service.correctLine('contract-1', PENALTY, REMOVE, 'admin-9', NOW),
      ).rejects.toBe(failure);
    });
  });

  // PBI-32 (32.2): an adjustment edited or deleted under the contract lock, with its history row
  // and its Log Aktivitas entry landing with it or not at all (OWASP A08, A09:2025).
  describe('changing an adjustment', () => {
    const NOW = new Date('2026-11-30T05:00:00.000Z');
    const EDIT = { amount: 150_000, reason: 'Nominal event dikoreksi' };
    const saved = {
      id: 'adj-1',
      amount: new Prisma.Decimal('200000'),
      reason: 'Bonus event',
      actor_user_id: 'admin-1',
      created_at: new Date('2026-11-01T02:00:00.000Z'),
    };

    /** Fixed rate 1.000.000 + the 200.000 adjustment = 1.200.000. */
    function frozen() {
      return {
        fixedRate: { amount: 1_000_000, status: 'calculated', lines: [] },
        additionalContent: { amount: 0, status: 'calculated', lines: [] },
        performanceBonus: { amount: 0, status: 'calculated', lines: [] },
        penalty: { amount: 0, status: 'calculated', lines: [] },
        adjustments: [
          {
            id: 'adj-1',
            amount: 200_000,
            reason: 'Bonus event',
            actorId: 'admin-1',
            createdAt: '2026-11-01T02:00:00.000Z',
          },
        ],
        rawTotal: 1_200_000,
        total: 1_200_000,
        floored: false,
        finalizedAt: '2026-11-20T03:00:00.000Z',
        finalizedTotal: 1_200_000,
      };
    }

    function invoiceRow(status: string, snapshot: unknown = null) {
      return {
        id: 'invoice-1',
        status,
        version: 4,
        snapshot,
        contracts: {
          creators: {
            id: 'creator-1',
            first_name: 'Rangga',
            middle_name: null,
            last_name: 'Pratama',
          },
        },
      };
    }

    const edit = () =>
      service.updateAdjustment('contract-1', 'adj-1', EDIT, 'admin-9', NOW);
    const remove = () =>
      service.deleteAdjustment('contract-1', 'adj-1', 'admin-9', NOW);

    beforeEach(() => {
      prisma.contracts.findUnique.mockResolvedValue({ id: 'contract-1' });
      prisma.invoices.findUnique.mockResolvedValue(invoiceRow('running'));
      prisma.invoice_adjustments.findFirst.mockResolvedValue(saved);
      prisma.invoice_adjustments.update.mockResolvedValue({
        ...saved,
        amount: new Prisma.Decimal('150000'),
        reason: EDIT.reason,
      });
      prisma.invoice_adjustments.delete.mockResolvedValue(saved);
      prisma.invoice_adjustment_changes.create.mockResolvedValue({});
    });

    // AC 8: two edits queued on the contract lock are dated in the order they land, so the later
    // one's old amount follows the earlier one's new amount in Aktivitas.
    it.each([
      [
        'an edit',
        () => service.updateAdjustment('contract-1', 'adj-1', EDIT, 'admin-9'),
      ],
      [
        'a delete',
        () => service.deleteAdjustment('contract-1', 'adj-1', 'admin-9'),
      ],
    ])(
      'dates %s after the contract lock is held, not when the request arrived',
      async (_case, change) => {
        const arrived = new Date('2026-11-30T05:00:00.000Z');
        const landed = new Date('2026-11-30T05:00:03.000Z');
        vi.useFakeTimers({ toFake: ['Date'], now: arrived });
        prisma.$queryRaw.mockImplementation(async () => {
          vi.setSystemTime(landed);
          return [];
        });

        try {
          await change();

          expect(prisma.invoice_adjustment_changes.create).toHaveBeenCalledWith(
            {
              data: expect.objectContaining({ created_at: landed }),
            },
          );
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it('locks the contract before it reads the invoice', async () => {
      await edit();

      // What the change needs: the guard's status and version, the snapshot, and whose invoice.
      expect(prisma.invoices.findUnique).toHaveBeenCalledWith({
        where: { contract_id: 'contract-1' },
        select: {
          id: true,
          status: true,
          version: true,
          snapshot: true,
          contracts: {
            select: {
              creators: {
                select: {
                  id: true,
                  first_name: true,
                  middle_name: true,
                  last_name: true,
                },
              },
            },
          },
        },
      });

      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'ReadCommitted',
      });
      expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.invoices.findUnique.mock.invocationCallOrder[0],
      );
    });

    // OWASP Top 10:2025 A01 (Broken Access Control): the adjustment is looked up within the
    // invoice named by the path, so another invoice's id finds nothing.
    it('edits an adjustment of the running invoice, keeping who recorded it, and moves its version', async () => {
      const result = await edit();

      expect(prisma.invoice_adjustments.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'adj-1', invoice_id: 'invoice-1' },
        }),
      );
      const [{ where, data }] = prisma.invoice_adjustments.update.mock.calls[0];
      expect(where).toEqual({ id: 'adj-1' });
      expect(Object.keys(data).sort()).toEqual(['amount', 'reason']);
      expect(data.amount.toFixed(2)).toBe('150000.00');
      expect(data.reason).toBe(EDIT.reason);
      expect(prisma.invoices.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { id: 'invoice-1', status: 'running', version: 4 },
        data: { version: 5 },
      });
      expect(result).toEqual({
        invoiceStatus: 'accruing',
        version: 5,
        adjustment: {
          id: 'adj-1',
          amount: 150_000,
          reason: EDIT.reason,
          actorId: 'admin-1',
          createdAt: '2026-11-01T02:00:00.000Z',
        },
        snapshot: null,
      });
    });

    it('keeps the edit in the adjustment history with both amounts, the reason, who and when (AC 8)', async () => {
      await edit();

      const [{ data }] = prisma.invoice_adjustment_changes.create.mock.calls[0];
      expect(data).toMatchObject({
        invoice_id: 'invoice-1',
        adjustment_id: 'adj-1',
        action: 'updated',
        reason: EDIT.reason,
        actor_user_id: 'admin-9',
        created_at: NOW,
      });
      expect(data.old_amount.toFixed(2)).toBe('200000.00');
      expect(data.new_amount.toFixed(2)).toBe('150000.00');
    });

    // The edit overwrites the adjustment's row, so its first words stay in the history: Aktivitas
    // keeps telling what was added and when, not what it reads today.
    it('keeps the reason the edit replaced and when the adjustment was added', async () => {
      await edit();

      const [{ data }] = prisma.invoice_adjustment_changes.create.mock.calls[0];
      expect(data).toMatchObject({
        old_reason: 'Bonus event',
        adjustment_created_at: saved.created_at,
      });
    });

    it('writes the edit to Log Aktivitas after the change', async () => {
      await edit();

      expect(prisma.audit_logs.create).toHaveBeenCalledExactlyOnceWith({
        data: {
          actor_user_id: 'admin-9',
          actor_name: 'Rani',
          actor_role: 'admin',
          category: 'invoice_pembayaran',
          action: 'invoice_adjustment_updated',
          target_type: 'invoice',
          target_id: 'invoice-1',
          target_label: 'Invoice Rangga Pratama',
          creator_id: 'creator-1',
          old_values: { amount: 200_000 },
          new_values: { amount: 150_000 },
          note: 'Penyesuaian: Nominal event dikoreksi',
        },
      });
      expect(
        prisma.audit_logs.create.mock.invocationCallOrder[0],
      ).toBeGreaterThan(
        prisma.invoice_adjustments.update.mock.invocationCallOrder[0],
      );
    });

    // AC 9: the total the creator sees moves at once, and the total from Finalize never does.
    it('edits an adjustment of a Final invoice in its snapshot and moves the total', async () => {
      prisma.invoices.findUnique.mockResolvedValue(
        invoiceRow('finalized', frozen()),
      );

      const result = await edit();

      const [{ where, data }] = prisma.invoices.updateMany.mock.calls[0];
      expect(where).toEqual({
        id: 'invoice-1',
        status: 'finalized',
        version: 4,
      });
      expect(data.version).toBe(5);
      expect(data.snapshot.adjustments).toEqual([
        expect.objectContaining({
          id: 'adj-1',
          amount: 150_000,
          reason: EDIT.reason,
        }),
      ]);
      expect(data.snapshot.total).toBe(1_150_000);
      expect(data.snapshot.finalizedTotal).toBe(1_200_000);
      expect(result).toMatchObject({
        invoiceStatus: 'finalized',
        version: 5,
        snapshot: data.snapshot,
      });
      expect(prisma.audit_logs.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          old_values: { amount: 200_000, total: 1_200_000 },
          new_values: { amount: 150_000, total: 1_150_000 },
        }),
      });
    });

    it('deletes an adjustment of a Final invoice and takes it out of the snapshot', async () => {
      prisma.invoices.findUnique.mockResolvedValue(
        invoiceRow('finalized', frozen()),
      );

      const result = await remove();

      expect(prisma.invoice_adjustments.delete).toHaveBeenCalledWith({
        where: { id: 'adj-1' },
      });
      const [{ data }] = prisma.invoices.updateMany.mock.calls[0];
      expect(data.snapshot.adjustments).toEqual([]);
      expect(data.snapshot.total).toBe(1_000_000);
      expect(result).toEqual({
        invoiceStatus: 'finalized',
        version: 5,
        adjustment: null,
        snapshot: data.snapshot,
      });
    });

    // The history keeps what the deleted adjustment was for: a delete asks for no reason of its own.
    it('keeps the delete in the history with the amount it took away and its own reason', async () => {
      await remove();

      const [{ data }] = prisma.invoice_adjustment_changes.create.mock.calls[0];
      expect(data).toMatchObject({
        adjustment_id: 'adj-1',
        action: 'deleted',
        new_amount: null,
        reason: 'Bonus event',
        old_reason: 'Bonus event',
        adjustment_created_at: saved.created_at,
        actor_user_id: 'admin-9',
      });
      expect(data.old_amount.toFixed(2)).toBe('200000.00');
      expect(prisma.audit_logs.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'invoice_adjustment_deleted',
          old_values: { amount: 200_000 },
          new_values: { amount: null },
          note: 'Penyesuaian dihapus: Bonus event',
        }),
      });
    });

    it('deletes an adjustment of a running invoice without a snapshot to move', async () => {
      const result = await remove();

      expect(prisma.invoices.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { id: 'invoice-1', status: 'running', version: 4 },
        data: { version: 5 },
      });
      expect(result).toEqual({
        invoiceStatus: 'accruing',
        version: 5,
        adjustment: null,
        snapshot: null,
      });
    });

    it('stamps the change with the current moment when none is given', async () => {
      const before = Date.now();

      await service.deleteAdjustment('contract-1', 'adj-1', 'admin-9');

      const [{ data }] = prisma.invoice_adjustment_changes.create.mock.calls[0];
      expect(data.created_at.getTime()).toBeGreaterThanOrEqual(before);
    });

    // OWASP Top 10:2025 A01 (Broken Access Control): an id from another invoice is not found.
    it.each([
      ['edit', edit],
      ['delete', remove],
    ])(
      'answers 404 to %s an adjustment this invoice does not hold, writing nothing',
      async (_name, act) => {
        prisma.invoice_adjustments.findFirst.mockResolvedValue(null);

        const error = await rejection(act());

        expect(error).toBeInstanceOf(NotFoundException);
        expect((error as NotFoundException).getResponse()).toEqual({
          code: 'ADJUSTMENT_NOT_FOUND',
          message: 'Penyesuaian tidak ditemukan',
        });
        expect(prisma.invoices.updateMany).not.toHaveBeenCalled();
        expect(prisma.invoice_adjustment_changes.create).not.toHaveBeenCalled();
      },
    );

    it('answers 404 for a contract with no invoice yet: it has no adjustment', async () => {
      prisma.invoices.findUnique.mockResolvedValue(null);

      const error = await rejection(edit());

      expect((error as NotFoundException).getResponse()).toMatchObject({
        code: 'ADJUSTMENT_NOT_FOUND',
      });
    });

    it('answers 404 for a contract that does not exist', async () => {
      prisma.invoices.findUnique.mockResolvedValue(null);
      prisma.contracts.findUnique.mockResolvedValue(null);

      const error = await rejection(remove());

      expect((error as NotFoundException).getResponse()).toMatchObject({
        code: 'CONTRACT_NOT_FOUND',
      });
    });

    // AC 12: once the creator acknowledged, nothing they accepted moves.
    it.each([
      ['creator_acked', 'INVOICE_ALREADY_ACKNOWLEDGED'],
      ['payment_uploaded', 'INVOICE_ALREADY_ACKNOWLEDGED'],
      ['paid', 'INVOICE_ALREADY_ACKNOWLEDGED'],
      ['cancelled', 'INVOICE_CANCELLED'],
    ])(
      'refuses a %s invoice with %s and writes nothing',
      async (status, code) => {
        prisma.invoices.findUnique.mockResolvedValue(
          invoiceRow(status, frozen()),
        );

        for (const attempt of [edit(), remove()]) {
          const error = await rejection(attempt);
          expect(error).toBeInstanceOf(ConflictException);
          expect((error as ConflictException).getResponse()).toMatchObject({
            code,
          });
        }
        expect(prisma.invoice_adjustments.update).not.toHaveBeenCalled();
        expect(prisma.invoice_adjustments.delete).not.toHaveBeenCalled();
        expect(prisma.invoices.updateMany).not.toHaveBeenCalled();
        expect(prisma.audit_logs.create).not.toHaveBeenCalled();
      },
    );

    // The version is claimed first: when the creator acknowledged in between, nothing else is written.
    it('refuses with 409 when the creator acknowledged between the read and the write', async () => {
      prisma.invoices.findUnique.mockResolvedValue(
        invoiceRow('finalized', frozen()),
      );
      prisma.invoices.updateMany.mockResolvedValue({ count: 0 });

      const error = await rejection(edit());

      expect((error as ConflictException).getResponse()).toEqual({
        code: 'INVOICE_ALREADY_ACKNOWLEDGED',
        message: 'Invoice sudah di-acknowledge',
      });
      expect(prisma.invoice_adjustments.update).not.toHaveBeenCalled();
      expect(prisma.invoice_adjustment_changes.create).not.toHaveBeenCalled();
    });

    it('refuses a Final invoice whose snapshot cannot be read', async () => {
      prisma.invoices.findUnique.mockResolvedValue(
        invoiceRow('finalized', { total: 5 }),
      );

      const error = await rejection(remove());

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'INVOICE_SNAPSHOT_UNREADABLE',
      });
      expect(prisma.invoice_adjustments.delete).not.toHaveBeenCalled();
    });

    it('fails the change when its entry cannot be written, so it rolls back', async () => {
      const failure = new Error('log failed');
      prisma.audit_logs.create.mockRejectedValue(failure);

      await expect(edit()).rejects.toBe(failure);
    });
  });
});
