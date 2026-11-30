import {
  correctMove,
  readsAgain,
  removeMove,
  revertMove,
  type LineMoveReceiver,
  type MovableLine,
} from "./line-moves";

const CONTRACT = "11111111-1111-4111-8111-111111111111";
const LINE = {
  target: {
    component: "penalty",
    contentId: "33333333-3333-4333-8333-333333333333",
  },
  name: "Review Serum",
  systemAmount: "Rp150.000",
} satisfies MovableLine;

// The receiver is stubbed: the server actions behind it are invoice-actions.server.test's.
function receiver(): LineMoveReceiver {
  return {
    correct: vi.fn().mockResolvedValue({ ok: true }),
    revert: vi.fn().mockResolvedValue({ ok: true }),
  };
}

describe("correctMove", () => {
  it("runs at once and corrects the line to the typed amount, toasting Nominal diperbarui.", async () => {
    const actions = receiver();
    const draft = { amount: "50000", reason: "Brief berubah di tengah jalan" };
    const move = correctMove(actions, CONTRACT, LINE, draft);

    expect(move.confirm).toBeNull();
    expect(move.done).toBe("Nominal diperbarui.");
    await expect(move.run()).resolves.toStrictEqual({ ok: true });
    expect(actions.correct).toHaveBeenCalledExactlyOnceWith(
      CONTRACT,
      LINE.target,
      draft,
    );
    expect(actions.revert).not.toHaveBeenCalled();
  });
});

describe("removeMove", () => {
  // Hapus dari Penalti / Hapus dari Bonus saves 0 at once, as the prototype does (AC 2).
  it.each([
    [LINE, "Baris dihapus dari penalti."],
    [
      {
        ...LINE,
        target: {
          component: "bonus",
          contentId: LINE.target.contentId,
          platform: "instagram",
        },
      } satisfies MovableLine,
      "Baris dihapus dari bonus.",
    ],
  ])(
    "runs at once and corrects %j to 0 with its reason, toasting %s",
    async (line, toast) => {
      const actions = receiver();
      const move = removeMove(
        actions,
        CONTRACT,
        line,
        "Konten dibatalkan brand",
      );

      expect(move.confirm).toBeNull();
      expect(move.done).toBe(toast);
      await move.run();
      expect(actions.correct).toHaveBeenCalledExactlyOnceWith(
        CONTRACT,
        line.target,
        {
          amount: "0",
          reason: "Konten dibatalkan brand",
        },
      );
    },
  );
});

describe("revertMove", () => {
  it("asks first, in the prototype's words, and runs only when run", async () => {
    const actions = receiver();
    const move = revertMove(actions, CONTRACT, LINE);

    expect(move.confirm).toStrictEqual({
      title: "Kembalikan ke hitungan sistem?",
      message: '"Review Serum" kembali ke Rp150.000.',
      confirmLabel: "Kembalikan",
    });
    expect(move.done).toBe("Nominal dikembalikan ke hitungan sistem.");
    // Built and held while the dialog asks: nothing is sent until the admin confirms.
    expect(actions.revert).not.toHaveBeenCalled();

    await move.run();
    expect(actions.revert).toHaveBeenCalledExactlyOnceWith(
      CONTRACT,
      LINE.target,
    );
    expect(actions.correct).not.toHaveBeenCalled();
  });
});

// OWASP A10:2025: 32.1 keeps no version on a line; it locks the invoice and checks its status
// as it writes. A refusal that says the invoice moved under the admin means what they see is out
// of date, so the Rincian reads it again rather than leave a move that can no longer go.
describe("readsAgain", () => {
  it.each([
    "INVOICE_ALREADY_ACKNOWLEDGED",
    "INVOICE_NOT_FINALIZED",
    "INVOICE_CANCELLED",
    "INVOICE_LINE_NOT_CORRECTED",
    "INVOICE_LINE_NOT_FOUND",
  ])("reads the invoice again after %s", (code) => {
    expect(readsAgain({ ok: false, code, message: "x" })).toBe(true);
  });

  it.each(["INVALID", "FORBIDDEN", "HTTP_500", "constructor"])(
    "leaves the Rincian as it is after %s, which reading again would not change",
    (code) => {
      expect(readsAgain({ ok: false, code, message: "x" })).toBe(false);
    },
  );

  it("leaves it after a move that went through, which reads the invoice again anyway", () => {
    expect(readsAgain({ ok: true })).toBe(false);
  });
});
