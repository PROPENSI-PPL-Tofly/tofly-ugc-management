import {
  ADMIN_EVENT_TEXT,
  adminInvoiceHint,
  adminInvoiceView,
  adminTotalLabel,
  adminTotalNote,
} from "./admin-invoice-view";
import { invoiceActivity } from "./creator-invoice";
import type { InvoiceRow } from "./invoice";
import type { InvoiceBreakdown } from "./invoice-breakdown";

const CONTRACT = "11111111-1111-4111-8111-111111111111";

const BREAKDOWN: InvoiceBreakdown = {
  creatorName: "Maya Kusuma",
  fixed: {
    period: { number: 1, start: "2026-03-21", end: "2026-09-20", quotaDone: 2, quotaTotal: 6 },
    total: 2500000,
    notStarted: false,
  },
  extra: { lines: [], total: 0 },
  bonus: { lines: [], total: 0, performance: "ready", rules: { tiers: [], specificBonus: 0 } },
  penalty: { lines: [], total: 0 },
};

const ROW: InvoiceRow = {
  creatorId: "creator-maya",
  creatorName: "Maya Kusuma",
  contractId: CONTRACT,
  periodNumber: 1,
  contractStatus: "active",
  contractEnd: "2026-09-20",
  fixedAmount: 2500000,
  extraAmount: 0,
  bonusAmount: null,
  penaltyAmount: 0,
  totalAmount: 2500000,
  floored: false,
  dataWaiting: false,
  pendingBonus: null,
  invoiceStatus: "accruing",
  adjustments: [],
  frozenAt: null,
};

describe("adminInvoiceView", () => {
  it("reads a running invoice as the creator's page reads it, with nothing reached past Berjalan", () => {
    expect(adminInvoiceView(ROW, BREAKDOWN)).toEqual({
      contractId: CONTRACT,
      periodNumber: 1,
      periodStart: "2026-03-21",
      periodEnd: "2026-09-20",
      notStarted: false,
      status: "accruing",
      fixedAmount: 2500000,
      extraAmount: 0,
      bonusAmount: null,
      penaltyAmount: 0,
      adjustments: [],
      totalAmount: 2500000,
      floored: false,
      breakdown: BREAKDOWN,
      reachedAt: { finalized: null, creator_acked: null, payment_uploaded: null, paid: null },
      proof: null,
      comments: [],
    });
  });

  it("dates each step from the row: frozen, acknowledged, proof uploaded and confirmed", () => {
    const view = adminInvoiceView(
      {
        ...ROW,
        invoiceStatus: "paid",
        frozenAt: "2026-09-21T02:00:00.000Z",
        payment: {
          acknowledgedAt: "2026-09-22T02:00:00.000Z",
          receivedAt: "2026-09-24T02:00:00.000Z",
          proof: { fileName: "bukti.pdf", href: `/api/invoices/${CONTRACT}/payment-proof`, uploadedAt: "2026-09-23T02:00:00.000Z" },
        },
      },
      BREAKDOWN,
    );

    expect(view.reachedAt).toEqual({
      finalized: "2026-09-21T02:00:00.000Z",
      creator_acked: "2026-09-22T02:00:00.000Z",
      payment_uploaded: "2026-09-23T02:00:00.000Z",
      paid: "2026-09-24T02:00:00.000Z",
    });
    expect(view.proof).toEqual({
      fileName: "bukti.pdf",
      url: `/api/invoices/${CONTRACT}/payment-proof`,
      uploadedAt: "2026-09-23T02:00:00.000Z",
    });
  });

  it("takes the contract's last day when the breakdown does not know the period's dates", () => {
    const unknown = { ...BREAKDOWN, fixed: { ...BREAKDOWN.fixed, period: { ...BREAKDOWN.fixed.period, start: null, end: null } } };

    const view = adminInvoiceView(ROW, unknown);

    expect(view.periodStart).toBe("2026-09-20");
    expect(view.periodEnd).toBe("2026-09-20");
  });

  it("says a contract that has not started has nothing billed yet", () => {
    const upcoming = { ...BREAKDOWN, fixed: { ...BREAKDOWN.fixed, notStarted: true } };

    expect(adminInvoiceView(ROW, upcoming).notStarted).toBe(true);
  });
});

// SCRUM-334: the shared header reads the original end; the reason stays on the admin's row.
describe("adminInvoiceView for a contract ended early", () => {
  it("carries the end the contract had before it was ended early, and not why", () => {
    const view = adminInvoiceView(
      { ...ROW, earlyEnd: { originalEndDate: "2026-12-31", reason: "fraud" } },
      BREAKDOWN,
    );

    expect(view.originalEndDate).toBe("2026-12-31");
    expect(JSON.stringify(view)).not.toContain("fraud");
  });

  it("carries no original end on a contract that runs its course", () => {
    expect(adminInvoiceView(ROW, BREAKDOWN)).not.toHaveProperty("originalEndDate");
  });
});

describe("adminTotalLabel", () => {
  it.each([
    ["accruing", "Total Sementara"],
    ["finalized", "Total Final"],
    ["creator_acked", "Total Final"],
    ["payment_uploaded", "Total Final"],
    ["paid", "Total Dibayarkan"],
  ] as const)("names a %s invoice's total %s", (status, label) => {
    expect(adminTotalLabel(status)).toBe(label);
  });
});

describe("adminTotalNote", () => {
  it.each(["accruing", "finalized"] as const)("says a %s total can still move until the creator acknowledges", (status) => {
    expect(adminTotalNote(status)).toBe("Bisa berubah sampai creator ack invoice.");
  });

  it.each(["creator_acked", "payment_uploaded", "paid"] as const)("adds nothing once a %s total is settled", (status) => {
    expect(adminTotalNote(status)).toBeNull();
  });
});

describe("adminInvoiceHint", () => {
  const view = adminInvoiceView(ROW, BREAKDOWN);

  it("says when a running invoice can be finalized: the day after the contract's last", () => {
    expect(adminInvoiceHint(view, "2026-09-20", "2026-09-20")).toBe("Finalize mulai 21 Sep 2026.");
  });

  it("crosses a month and a year to name that day", () => {
    expect(adminInvoiceHint(view, "2026-12-31", "2026-10-01")).toBe("Finalize mulai 1 Jan 2027.");
  });

  it("says nothing once a running invoice can be finalized: the button says it", () => {
    expect(adminInvoiceHint(view, "2026-09-20", "2026-09-21")).toBeNull();
  });

  it("says a contract that has not started is not billed yet", () => {
    expect(adminInvoiceHint({ ...view, notStarted: true }, "2026-09-20", "2026-01-01")).toBe("Kontrak belum dimulai.");
  });

  it.each([
    ["finalized", "Menunggu ack creator."],
    ["creator_acked", null],
    ["payment_uploaded", "Menunggu konfirmasi creator."],
    ["paid", "Lunas"],
  ] as const)("says whose move a %s invoice waits on", (status, hint) => {
    expect(adminInvoiceHint({ ...view, status }, "2026-09-20", "2026-10-01")).toBe(hint);
  });
});

describe("ADMIN_EVENT_TEXT", () => {
  it("tells the invoice's story in the admin's words", () => {
    const view = adminInvoiceView(
      {
        ...ROW,
        invoiceStatus: "creator_acked",
        frozenAt: "2026-09-21T02:00:00.000Z",
        payment: { acknowledgedAt: "2026-09-22T02:00:00.000Z", receivedAt: null, proof: null },
      },
      BREAKDOWN,
    );

    expect(invoiceActivity(view, ADMIN_EVENT_TEXT).map((entry) => entry.text)).toEqual([
      "Admin memfinalisasi invoice · Rp2.500.000",
      "Creator meng-acknowledge invoice",
    ]);
  });

  // PBI-23, 23.11: the finalizer comes with the breakdown, the proof's sender with the row, which
  // the table reads again right after an upload, so the name shows without reopening the panel.
  it("names the acting Admins on their steps", () => {
    const view = adminInvoiceView(
      {
        ...ROW,
        invoiceStatus: "paid",
        frozenAt: "2026-09-21T02:00:00.000Z",
        payment: {
          acknowledgedAt: "2026-09-22T02:00:00.000Z",
          receivedAt: "2026-09-24T02:00:00.000Z",
          proof: {
            fileName: "bukti.pdf",
            href: "/api/invoices/c/payment-proof",
            uploadedAt: "2026-09-23T02:00:00.000Z",
            uploadedBy: "Bima Santoso",
          },
        },
      },
      { ...BREAKDOWN, finalizedBy: "Sinta Dewi" },
    );

    expect(invoiceActivity(view, ADMIN_EVENT_TEXT).map((entry) => entry.text)).toEqual([
      "Sinta Dewi memfinalisasi invoice · Rp2.500.000",
      "Creator meng-acknowledge invoice",
      "Bima Santoso mengirim bukti bayar",
      "Creator mengonfirmasi pembayaran diterima",
    ]);
  });

  it("names the Admin who added an adjustment, beside the steps in time order", () => {
    const adjustment = {
      id: "22222222-2222-4222-8222-222222222222",
      amount: -75000,
      reason: "Koreksi kelebihan tagihan",
      createdAt: "2026-09-21T05:00:00.000Z",
      actorName: "Bima Santoso",
    };
    const view = adminInvoiceView(
      { ...ROW, invoiceStatus: "finalized", frozenAt: "2026-09-21T02:00:00.000Z", adjustments: [adjustment] },
      { ...BREAKDOWN, finalizedBy: "Sinta Dewi" },
    );

    expect(invoiceActivity(view, ADMIN_EVENT_TEXT).map((entry) => entry.text)).toEqual([
      "Sinta Dewi memfinalisasi invoice · Rp2.500.000",
      "Bima Santoso menambah penyesuaian: Koreksi kelebihan tagihan (−Rp75.000)",
    ]);
  });

  it("words the two creator steps as they were", () => {
    expect(ADMIN_EVENT_TEXT.creator_acked).toBe("Creator meng-acknowledge invoice");
    expect(ADMIN_EVENT_TEXT.paid).toBe("Creator mengonfirmasi pembayaran diterima");
  });
});

// QA: a cancelled invoice still read "Total Final" over an amount, as if it were owed.
describe("adminTotalLabel for an invoice an early end cancelled", () => {
  it("says the total is not paid, and adds no note that it may still change", () => {
    expect(adminTotalLabel("cancelled")).toBe("Dibatalkan, tidak dibayar");
    expect(adminTotalNote("cancelled")).toBeNull();
  });
});

// PBI-32 (32.4): the admin's Aktivitas tells the adjustments' edits and deletes too (AC 8).
describe("adminInvoiceView with adjustment changes", () => {
  it("hands them on from the breakdown", () => {
    const change = {
      id: "a1",
      action: "deleted" as const,
      oldAmount: 200000,
      newAmount: null,
      reason: "Bonus event",
      actorName: "Rina",
      createdAt: "2026-11-25T03:00:00Z",
    };

    expect(adminInvoiceView(ROW, { ...BREAKDOWN, adjustmentChanges: [change] }).adjustmentChanges).toEqual([change]);
  });
});
