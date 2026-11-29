import {
  correctMove,
  removeMove,
  type LineMoveReceiver,
  type MovableLine,
} from "./line-moves";

const CONTRACT = "11111111-1111-4111-8111-111111111111";
const LINE: MovableLine = {
  target: {
    component: "penalty",
    contentId: "33333333-3333-4333-8333-333333333333",
  },
  name: "Review Serum",
  systemAmount: "Rp150.000",
};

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
