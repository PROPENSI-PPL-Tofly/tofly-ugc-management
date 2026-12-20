import type {
  InvoiceAdjustmentDto,
  InvoiceSnapshotDto,
  InvoiceView,
} from '../invoices/dto/invoice-list.dto.js';
import type { InvoiceCommentDto } from '../invoices/dto/invoice-payment.dto.js';
import type { InvoiceCommentReader } from '../invoices/invoice-comments.service.js';
import type { PaymentProofReader } from '../invoices/payment-proof.service.js';
import { MyInvoicesService } from './my-invoices.service.js';

const CREATOR = '5b0c8a4e-2f1d-4c3b-9a8e-7d6f5e4c3b2a';
const ADMIN = '99999999-9999-4999-8999-999999999999';
const TODAY = new Date('2026-10-20T03:00:00.000Z');

const ADJUSTMENT: InvoiceAdjustmentDto = {
  id: 'adj-1',
  amount: 50_000,
  reason: 'Ongkos kirim produk',
  actorId: ADMIN,
  createdAt: '2026-10-01T02:00:00.000Z',
};
/** What the creator reads of an adjustment: what and why, not which admin recorded it. */
const ADJUSTMENT_FOR_CREATOR = {
  id: 'adj-1',
  amount: 50_000,
  reason: 'Ongkos kirim produk',
  createdAt: '2026-10-01T02:00:00.000Z',
};

const component = (amount: number) => ({
  amount,
  status: 'calculated' as const,
  lines: [],
});

function snapshot(): InvoiceSnapshotDto {
  return {
    fixedRate: component(1_000_000),
    additionalContent: component(0),
    performanceBonus: component(0),
    penalty: component(0),
    adjustments: [ADJUSTMENT],
    rawTotal: 1_050_000,
    total: 1_050_000,
    floored: false,
    finalizedAt: '2026-10-05T03:00:00.000Z',
  };
}

function view(contractId: string, overrides: Partial<InvoiceView> = {}) {
  return {
    creatorId: CREATOR,
    creatorName: 'Rangga Pratama',
    contract: {
      id: contractId,
      status: 'expired',
      startDate: '2026-07-01',
      endDate: '2026-09-30',
      lastDay: '2026-09-30',
      period: 1,
    },
    components: {
      fixedRate: component(1_000_000),
      additionalContent: component(0),
      performanceBonus: component(0),
      penalty: component(0),
    },
    rawTotal: 1_000_000,
    total: 1_000_000,
    floored: false,
    invoiceStatus: 'accruing',
    adjustments: [],
    snapshot: null,
    periodNumber: 1,
    formula: null,
    acknowledgedAt: null,
    paidAt: null,
    rateChanges: [],
    adjustmentChanges: [],
    version: 0,
    ...overrides,
  } as InvoiceView;
}

const COMMENT: InvoiceCommentDto = {
  id: 'comment-1',
  authorName: 'Admin',
  authorRole: 'admin',
  text: 'Sudah ditransfer ya.',
  createdAt: '2026-10-06T03:00:00.000Z',
};

function stubs(views: InvoiceView[]) {
  const invoices = { forCreator: vi.fn().mockResolvedValue(views) };
  const proofs = {
    forContracts: vi
      .fn<PaymentProofReader['forContracts']>()
      .mockResolvedValue(new Map()),
  };
  const comments = {
    forContracts: vi
      .fn<InvoiceCommentReader['forContracts']>()
      .mockResolvedValue(new Map()),
  };
  const service = new MyInvoicesService(invoices, proofs, comments);
  return { invoices, proofs, comments, service };
}

describe('MyInvoicesService', () => {
  it("answers the creator's invoices with the creator's proof link and each thread, in the order given", async () => {
    const { invoices, proofs, comments, service } = stubs([
      view('current'),
      view('earlier', {
        invoiceStatus: 'paid',
        acknowledgedAt: '2026-10-06T03:00:00.000Z',
        paidAt: '2026-10-08T03:00:00.000Z',
      }),
    ]);
    const proof = {
      fileName: 'transfer.pdf',
      url: '/api/me/invoices/earlier/payment-proof',
      uploadedAt: '2026-10-07T03:00:00.000Z',
      uploadedBy: 'Sinta Dewi',
    };
    proofs.forContracts.mockResolvedValue(new Map([['earlier', proof]]));
    comments.forContracts.mockResolvedValue(new Map([['earlier', [COMMENT]]]));

    const { items } = await service.list(CREATOR, TODAY);

    expect(invoices.forCreator).toHaveBeenCalledExactlyOnceWith(CREATOR, TODAY);
    // One read each for every invoice, and the creator's own route to the file.
    expect(proofs.forContracts).toHaveBeenCalledExactlyOnceWith(
      ['current', 'earlier'],
      'creator',
    );
    expect(comments.forContracts).toHaveBeenCalledExactlyOnceWith([
      'current',
      'earlier',
    ]);
    expect(items).toEqual([
      { ...view('current'), paymentProof: null, comments: [] },
      {
        ...view('earlier', {
          invoiceStatus: 'paid',
          acknowledgedAt: '2026-10-06T03:00:00.000Z',
          paidAt: '2026-10-08T03:00:00.000Z',
        }),
        paymentProof: proof,
        comments: [COMMENT],
      },
    ]);
  });

  // OWASP A01: PBI-16's rate changes reach the creator without the admin behind them.
  it('answers the fixed rate changes without naming the admin', async () => {
    const change = {
      id: 'change-1',
      oldRate: 4_000_000,
      newRate: 4_500_000,
      createdAt: '2026-11-25T03:00:00.000Z',
    };
    const { service } = stubs([
      view('current', {
        rateChanges: [{ ...change, actorName: 'rina@example.com' }],
      }),
    ]);

    const { items } = await service.list(CREATOR, TODAY);

    expect(items[0].rateChanges).toEqual([change]);
  });

  // PBI-32 AC 8, OWASP A01: the creator reads each adjustment edit and delete, not who made it, and
  // the version they must name to acknowledge (AC 11).
  it('answers the adjustment changes without naming the admin, and the version', async () => {
    const change = {
      id: 'change-1',
      action: 'updated' as const,
      oldAmount: 200_000,
      newAmount: 150_000,
      reason: 'Salah input',
      createdAt: '2026-11-30T03:00:00.000Z',
      adjustmentId: 'adj-1',
      oldReason: 'Bonus event',
      adjustmentCreatedAt: '2026-11-01T02:00:00.000Z',
    };
    const { service } = stubs([
      view('current', {
        adjustmentChanges: [{ ...change, actorName: 'Rina Wijaya' }],
        version: 7,
      }),
    ]);

    const { items } = await service.list(CREATOR, TODAY);

    expect(items[0].adjustmentChanges).toEqual([
      { ...change, actorName: null },
    ]);
    expect(items[0].version).toBe(7);
  });

  // OWASP Top 10:2025 A01 (Broken Access Control): which admin recorded an adjustment is the
  // admin side's record; the creator reads what and why, at the top level and in the snapshot.
  it('leaves out which admin recorded each adjustment, in the live list and in the snapshot', async () => {
    const { service } = stubs([
      view('earlier', {
        invoiceStatus: 'finalized',
        adjustments: [ADJUSTMENT],
        snapshot: snapshot(),
      }),
    ]);

    const [item] = (await service.list(CREATOR, TODAY)).items;

    expect(item.adjustments).toEqual([ADJUSTMENT_FOR_CREATOR]);
    expect(item.snapshot).toEqual({
      ...snapshot(),
      adjustments: [ADJUSTMENT_FOR_CREATOR],
    });
    expect(JSON.stringify(item)).not.toContain(ADMIN);
  });

  // PBI-23 AC 25: invoice activity names the acting Admin for the creator too, never by id.
  it('keeps the name of the admin who recorded an adjustment, without their id', async () => {
    const { service } = stubs([
      view('earlier', {
        invoiceStatus: 'finalized',
        adjustments: [{ ...ADJUSTMENT, actorName: 'Sinta Dewi' }],
        snapshot: snapshot(),
      }),
    ]);

    const [item] = (await service.list(CREATOR, TODAY)).items;

    expect(item.adjustments).toEqual([
      { ...ADJUSTMENT_FOR_CREATOR, actorName: 'Sinta Dewi' },
    ]);
    expect(JSON.stringify(item)).not.toContain(ADMIN);
  });

  // PBI-32 AC 10, OWASP A01: the creator reads a corrected line's system amount and reason, as
  // "Disesuaikan Admin" shows them, but never which admin's id made or reverted the correction.
  it('answers a corrected line without the admin id, in the breakdown and in the snapshot', async () => {
    const corrected = {
      contentId: 'content-late',
      contentName: 'Review Serum',
      amount: 0,
      basis: { daysLate: 3 },
      correction: {
        systemAmount: 30_000,
        reason: 'Sudah izin telat',
        actorId: ADMIN,
        correctedAt: '2026-10-06T03:00:00.000Z',
      },
      corrections: [
        {
          action: 'corrected' as const,
          oldAmount: 30_000,
          newAmount: 0,
          reason: 'Sudah izin telat',
          actorId: ADMIN,
          at: '2026-10-06T03:00:00.000Z',
        },
      ],
    };
    const penalty = {
      amount: 0,
      status: 'calculated' as const,
      lines: [corrected],
    };
    const frozen = { ...snapshot(), penalty };
    const { service } = stubs([
      view('earlier', {
        invoiceStatus: 'finalized',
        components: {
          fixedRate: frozen.fixedRate,
          additionalContent: frozen.additionalContent,
          performanceBonus: frozen.performanceBonus,
          penalty,
        },
        snapshot: frozen,
      }),
    ]);

    const [item] = (await service.list(CREATOR, TODAY)).items;

    const forCreator = {
      contentId: 'content-late',
      contentName: 'Review Serum',
      amount: 0,
      basis: { daysLate: 3 },
      correction: {
        systemAmount: 30_000,
        reason: 'Sudah izin telat',
        correctedAt: '2026-10-06T03:00:00.000Z',
      },
      corrections: [
        {
          action: 'corrected',
          oldAmount: 30_000,
          newAmount: 0,
          reason: 'Sudah izin telat',
          at: '2026-10-06T03:00:00.000Z',
        },
      ],
    };
    expect(item.components.penalty.lines).toEqual([forCreator]);
    expect(item.snapshot?.penalty.lines).toEqual([forCreator]);
    expect(item.snapshot?.fixedRate).toEqual(component(1_000_000));
    expect(JSON.stringify(item)).not.toContain(ADMIN);
  });

  // PBI-32 AC 8: Aktivitas names who corrected a line for the creator too, by name, never by id.
  it('keeps the name of the admin who corrected a line, without their id', async () => {
    const named = {
      contentId: 'content-late',
      contentName: 'Review Serum',
      amount: 0,
      basis: {},
      correction: {
        systemAmount: 30_000,
        reason: 'Sudah izin telat',
        actorId: ADMIN,
        actorName: 'Sinta Dewi',
        correctedAt: '2026-10-06T03:00:00.000Z',
      },
      corrections: [
        {
          action: 'corrected' as const,
          oldAmount: 30_000,
          newAmount: 0,
          reason: 'Sudah izin telat',
          actorId: ADMIN,
          actorName: 'Sinta Dewi',
          at: '2026-10-06T03:00:00.000Z',
        },
      ],
    };
    const penalty = {
      amount: 0,
      status: 'calculated' as const,
      lines: [named],
    };
    const frozen = { ...snapshot(), penalty };
    const { service } = stubs([
      view('earlier', {
        invoiceStatus: 'finalized',
        components: { ...view('earlier').components, penalty },
        snapshot: frozen,
      }),
    ]);

    const [item] = (await service.list(CREATOR, TODAY)).items;

    for (const line of [
      item.components.penalty.lines[0],
      item.snapshot?.penalty.lines[0],
    ]) {
      expect(line?.correction?.actorName).toBe('Sinta Dewi');
      expect(line?.corrections?.[0].actorName).toBe('Sinta Dewi');
    }
    expect(JSON.stringify(item)).not.toContain(ADMIN);
  });

  // PBI-37 (SCRUM-334), OWASP A01: the creator reads the new last day and the end it replaced,
  // never why the contract was ended early.
  it('answers when an ended contract would have ended, never why it was ended', async () => {
    const { service } = stubs([
      view('ended', {
        contract: {
          id: 'ended',
          status: 'expired',
          startDate: '2026-07-01',
          endDate: '2026-09-15',
          lastDay: '2026-09-15',
          period: 1,
          endedEarly: true,
          originalEndDate: '2026-09-30',
          endReason: 'fraud',
        },
      }),
    ]);

    const { items } = await service.list(CREATOR, TODAY);

    expect(items[0].contract).toEqual({
      id: 'ended',
      status: 'expired',
      startDate: '2026-07-01',
      endDate: '2026-09-15',
      lastDay: '2026-09-15',
      period: 1,
      endedEarly: true,
      originalEndDate: '2026-09-30',
    });
  });

  it('answers no invoices for a creator with none', async () => {
    const { service } = stubs([]);

    await expect(service.list(CREATOR, TODAY)).resolves.toEqual({ items: [] });
  });

  it('works the invoices out as of now when no moment is given', async () => {
    const { invoices, service } = stubs([]);
    const before = Date.now();

    await service.list(CREATOR);

    const asOf = invoices.forCreator.mock.calls[0][1] as Date;
    expect(asOf.getTime()).toBeGreaterThanOrEqual(before);
    expect(asOf.getTime()).toBeLessThanOrEqual(Date.now());
  });
});
