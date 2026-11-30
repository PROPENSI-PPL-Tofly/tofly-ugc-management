import {
  BREAKDOWN_KINDS,
  breakdownPopup,
  type BonusLine,
  type InvoiceBreakdown,
} from "./invoice-breakdown";

const EMPTY_BREAKDOWN: InvoiceBreakdown = {
  creatorName: "Rangga Pratama",
  fixed: {
    period: { number: 2, start: "2026-09-01", end: "2026-11-30", quotaDone: 0, quotaTotal: 12 },
    total: 0,
    notStarted: false,
  },
  extra: { lines: [], total: 0 },
  bonus: {
    lines: [],
    total: 0,
    performance: "ready",
    rules: { tiers: [], specificBonus: 0 },
  },
  penalty: { lines: [], total: 0 },
};

function breakdown(patch: Partial<InvoiceBreakdown> = {}): InvoiceBreakdown {
  return { ...EMPTY_BREAKDOWN, ...patch };
}

describe("BREAKDOWN_KINDS", () => {
  it("names the four columns that open a popup, in the table's order", () => {
    expect(BREAKDOWN_KINDS).toEqual(["fixed", "extra", "bonus", "penalty"]);
  });
});

describe("breakdownPopup", () => {
  describe("title", () => {
    it.each([
      ["fixed", "Fixed Rate Kontrak · Rangga Pratama"],
      ["extra", "Fee Konten Tambahan · Rangga Pratama"],
      ["bonus", "Bonus Performa · Rangga Pratama"],
      ["penalty", "Penalti · Rangga Pratama"],
    ] as const)("names the %s column as the prototype's popup does, and the creator", (kind, title) => {
      expect(breakdownPopup(kind, breakdown()).title).toBe(title);
    });
  });

  describe("fixed rate", () => {
    const view = breakdownPopup(
      "fixed",
      breakdown({
        fixed: {
          period: { number: 2, start: "2026-09-01", end: "2026-11-30", quotaDone: 7, quotaTotal: 12 },
          total: 5000000,
          notStarted: false,
        },
      }),
    );

    it("is one line for the contract period, paid in full, never a list of contents", () => {
      expect(view.lines).toEqual([
        {
          key: "Kontrak Periode 2",
          contentId: null,
          name: "Kontrak Periode 2",
          detail: "1 Sep 2026 – 30 Nov 2026 · Kuota selesai 7/12",
          amount: "Rp5.000.000",
          tone: "plain",
        },
      ]);
    });

    it("totals the column as the invoice counted it, with no tier info and no note", () => {
      expect(view.total).toBe("Rp5.000.000");
      expect(view.info).toBeNull();
      expect(view.note).toBeNull();
    });

    it("leaves the dates out of a period that has none, keeping the quota", () => {
      const undated = breakdownPopup(
        "fixed",
        breakdown({
          fixed: {
            period: { number: 1, start: null, end: null, quotaDone: 0, quotaTotal: 10 },
            total: 3000000,
            notStarted: false,
          },
        }),
      );

      expect(undated.lines[0].detail).toBe("Kuota selesai 0/10");
    });

    it("says a contract has not started yet, rather than that nothing is filled in", () => {
      const view = breakdownPopup(
        "fixed",
        breakdown({ fixed: { ...EMPTY_BREAKDOWN.fixed, total: 0, notStarted: true } }),
      );

      expect(view.lines).toEqual([]);
      expect(view.empty).toBe("Kontrak belum dimulai.");
      expect(view.total).toBeNull();
    });

    it("says the contract's fixed rate is not filled in when a running contract has none", () => {
      const view = breakdownPopup("fixed", breakdown());

      expect(view.lines).toEqual([]);
      expect(view.empty).toBe("Fixed rate kontrak belum diisi.");
    });
  });

  describe("konten tambahan", () => {
    it("says a Specific content handed in late earned nothing, at Rp0", () => {
      const view = breakdownPopup(
        "extra",
        breakdown({
          extra: {
            lines: [
              { contentId: "c-1", name: "Promo tepat", rate: 100000, amount: 100000, late: false },
              { contentId: "c-2", name: "Promo telat", rate: 100000, amount: 0, late: true },
            ],
            total: 100000,
          },
        }),
      );

      expect(view.lines.map((line) => [line.name, line.detail, line.amount, line.tone])).toEqual([
        ["Promo tepat", "1 konten × Rp100.000", "Rp100.000", "plain"],
        ["Promo telat", "Telat — tidak dibayar", "Rp0", "plain"],
      ]);
      expect(view.total).toBe("Rp100.000");
    });

    it("lists each extra content with its own rate", () => {
      const view = breakdownPopup(
        "extra",
        breakdown({
          extra: {
            lines: [{ contentId: "c-9", name: "Promo 10.10", rate: 300000, amount: 300000 }],
            total: 300000,
          },
        }),
      );

      expect(view.lines).toEqual([
        {
          key: "c-9",
          contentId: "c-9",
          name: "Promo 10.10",
          detail: "1 konten × Rp300.000",
          amount: "Rp300.000",
          tone: "plain",
        },
      ]);
      expect(view.total).toBe("Rp300.000");
    });

    it("says no extra content is finished yet when there is none", () => {
      expect(breakdownPopup("extra", breakdown()).empty).toBe(
        "Belum ada konten tambahan yang selesai.",
      );
    });
  });

  describe("bonus", () => {
    it("words a Specific content's bonus as earned for being on time", () => {
      const view = breakdownPopup(
        "bonus",
        breakdown({
          bonus: {
            ...EMPTY_BREAKDOWN.bonus,
            lines: [{ kind: "specific", contentId: "c-9", name: "Promo 10.10", amount: 100000 }],
            total: 100000,
          },
        }),
      );

      expect(view.lines).toEqual([
        {
          key: "c-9",
          contentId: "c-9",
          name: "Promo 10.10",
          detail: "Bonus konten Specific tepat waktu",
          amount: "+ Rp100.000",
          tone: "plain",
        },
      ]);
      expect(view.total).toBe("Rp100.000");
    });

    it("words a performance bonus by its platform, the number reached and the tier it earned", () => {
      const view = breakdownPopup(
        "bonus",
        breakdown({
          bonus: {
            ...EMPTY_BREAKDOWN.bonus,
            lines: [
              {
                kind: "performance",
                contentId: "c-1",
                name: "Evg_1_Rangga_01102026",
                platform: "tiktok",
                metric: "views",
                value: 12500,
                tier: 2,
                amount: 250000,
              },
            ],
            total: 250000,
          },
        }),
      );

      expect(view.lines[0].detail).toBe("TikTok · 12.500 Views · Tier 2");
      expect(view.lines[0].amount).toBe("+ Rp250.000");
    });

    it.each([
      ["instagram", "likes", "Instagram · 900 Likes · Tier 1"],
      ["instagram", "comments", "Instagram · 900 Comments · Tier 1"],
      ["tiktok", "shares", "TikTok · 900 Shares · Tier 1"],
    ] as const)("words %s %s", (platform, metric, detail) => {
      const view = breakdownPopup(
        "bonus",
        breakdown({
          bonus: {
            ...EMPTY_BREAKDOWN.bonus,
            lines: [
              {
                kind: "performance",
                contentId: "c-1",
                name: "Konten",
                platform,
                metric,
                value: 900,
                tier: 1,
                amount: 1,
              },
            ],
            total: 1,
          },
        }),
      );

      expect(view.lines[0].detail).toBe(detail);
    });

    // PBI-28 AC 6: every bonus line says where its number came from and when it was synced.
    describe("where a line's number came from", () => {
      const viewOf = (extra: Partial<Extract<BonusLine, { kind: "performance" }>>) =>
        breakdownPopup(
          "bonus",
          breakdown({
            bonus: {
              ...EMPTY_BREAKDOWN.bonus,
              lines: [
                {
                  kind: "performance",
                  contentId: "c-1",
                  name: "Evg_1_Rangga_01102026",
                  platform: "tiktok",
                  metric: "views",
                  value: 12500,
                  tier: 2,
                  amount: 250000,
                  ...extra,
                },
              ],
              total: 250000,
            },
          }),
        ).lines[0];

      it.each([
        [
          "synced, with the moment in Jakarta's time",
          { source: "synced", lastSyncedAt: "2026-11-02T19:00:00.000Z" },
          "TikTok · 12.500 Views · Tier 2 · Tersinkron 3 Nov 2026, 02.00 WIB",
        ],
        ["synced, before any sync time was kept", { source: "synced", lastSyncedAt: null }, "TikTok · 12.500 Views · Tier 2 · Tersinkron"],
        ["typed in by an admin", { source: "manual", lastSyncedAt: null }, "TikTok · 12.500 Views · Tier 2 · Diisi manual"],
        [
          "typed in by an admin, with the Jakarta day it was typed in, as the prototype words it",
          { source: "manual", lastSyncedAt: null, manualAt: "2026-11-01T18:30:00.000Z" },
          "TikTok · 12.500 Views · Tier 2 · Diisi manual 2 Nov 2026",
        ],
        ["from before links carried a source", { source: null, lastSyncedAt: null }, "TikTok · 12.500 Views · Tier 2"],
      ] as const)("words a line %s", (_, extra, detail) => {
        expect(viewOf(extra).detail).toBe(detail);
      });

      // As the prototype's componentsHtml words it: a measured link below the first tier earned
      // nothing, so it says so, at "Rp0" rather than "+ Rp0" (review #160).
      it("words a link below Tier 1 as not reaching it, at Rp0", () => {
        const line = viewOf({ value: 800, tier: 0, amount: 0, source: "synced", lastSyncedAt: null });

        expect(line.detail).toBe("TikTok · 800 Views · Belum capai Tier 1 · Tersinkron");
        expect(line.amount).toBe("Rp0");
      });

      // 28.2's Rp0 line: no value or tier to show, and never "+ Rp0" as if something were earned.
      it("words a link frozen without data as such, at Rp0", () => {
        const line = viewOf({ noData: true, value: 0, tier: 0, amount: 0, source: null, lastSyncedAt: null });

        expect(line.detail).toBe("TikTok · Views · Tidak ada data");
        expect(line.amount).toBe("Rp0");
      });

      // The prototype's frozen no-data line names why the number is missing.
      it("names the state of a link frozen without data", () => {
        const line = viewOf({ noData: true, state: "sync_failed", value: 0, tier: 0, amount: 0 });

        expect(line.detail).toBe("TikTok · Tidak ada data (Gagal sinkron)");
        expect(line.amount).toBe("Rp0");
      });

      // AC 5: a link 28.1 judged but has no number for yet reads "Menunggu data", never "0 Views".
      it("words a link still waiting for its number by its state, with Menunggu data as the amount", () => {
        const line = viewOf({ waiting: true, state: "not_connected", value: 0, tier: 0, amount: 0 });

        expect(line.detail).toBe("TikTok · Akun belum terhubung");
        expect(line.amount).toBe("Menunggu data");
      });

      it("words a waiting link with no known state by its metric", () => {
        const line = viewOf({ waiting: true, state: null, value: 0, tier: 0, amount: 0 });

        expect(line.detail).toBe("TikTok · Views");
        expect(line.amount).toBe("Menunggu data");
      });
    });

    // PBI-28 28.4: on a finalized invoice each bonus line says the day it was locked, in Jakarta.
    describe("a locked bonus", () => {
      const performance = {
        kind: "performance" as const,
        contentId: "c-1",
        name: "Evg_1_Rangga_01102026",
        platform: "tiktok" as const,
        metric: "views" as const,
        value: 12500,
        tier: 2,
        amount: 250000,
        source: "synced" as const,
        lastSyncedAt: null,
      };
      const lockedView = (lockedOn: string | null) =>
        breakdownPopup(
          "bonus",
          breakdown({
            bonus: {
              ...EMPTY_BREAKDOWN.bonus,
              lockedOn,
              lines: [
                performance,
                { ...performance, platform: "instagram", noData: true, value: 0, tier: 0, amount: 0 },
                { kind: "specific", contentId: "c-2", name: "Spc_1_Rangga_05102026", amount: 100000 },
              ],
              total: 350000,
            },
          }),
        );

      it("ends every bonus line with the day it was locked, a no-data line and a Specific one included", () => {
        expect(lockedView("2026-11-02T17:00:00.000Z").lines.map((line) => line.detail)).toEqual([
          "TikTok · 12.500 Views · Tier 2 · Tersinkron · Dikunci pada 3 Nov 2026",
          "Instagram · Views · Tidak ada data · Dikunci pada 3 Nov 2026",
          "Bonus konten Specific tepat waktu · Dikunci pada 3 Nov 2026",
        ]);
      });

      it("says nothing is locked while the invoice still runs", () => {
        expect(lockedView(null).lines.map((line) => line.detail)).toEqual([
          "TikTok · 12.500 Views · Tier 2 · Tersinkron",
          "Instagram · Views · Tidak ada data",
          "Bonus konten Specific tepat waktu",
        ]);
      });
    });

    describe("the tier info above the lines", () => {
      const rules = {
        tiers: [
          {
            platform: "instagram" as const,
            metric: "views" as const,
            steps: [
              { min: 50000, bonus: 150000 },
              { min: 10000, bonus: 50000 },
            ],
          },
          { platform: "tiktok" as const, metric: "likes" as const, steps: [{ min: 2000, bonus: 75000 }] },
          { platform: "tiktok" as const, metric: "shares" as const, steps: [] },
        ],
        specificBonus: 100000,
      };

      it("states the rule, each platform's tiers lowest first, and the Specific bonus", () => {
        const view = breakdownPopup(
          "bonus",
          breakdown({ bonus: { ...EMPTY_BREAKDOWN.bonus, rules } }),
        );

        expect(view.info).toEqual([
          "Per konten, dipakai tier tertinggi yang tercapai.",
          "Instagram (Views) — Tier 1: ≥10.000 → Rp50.000 · Tier 2: ≥50.000 → Rp150.000",
          "TikTok (Likes) — Tier 1: ≥2.000 → Rp75.000",
          "Specific — Rp100.000 per konten Specific yang selesai tepat waktu",
        ]);
      });

      // A finalized invoice's saved rules come back from jsonb with TikTok first; the order shown
      // must not depend on that.
      it("lists Instagram before TikTok whatever order the rules arrive in", () => {
        const view = breakdownPopup(
          "bonus",
          breakdown({ bonus: { ...EMPTY_BREAKDOWN.bonus, rules: { ...rules, tiers: [...rules.tiers].reverse() } } }),
        );

        expect(view.info?.slice(1, 3)).toEqual([
          "Instagram (Views) — Tier 1: ≥10.000 → Rp50.000 · Tier 2: ≥50.000 → Rp150.000",
          "TikTok (Likes) — Tier 1: ≥2.000 → Rp75.000",
        ]);
      });

      it("is there even when no content has earned a bonus, so the admin sees what would", () => {
        const view = breakdownPopup(
          "bonus",
          breakdown({ bonus: { ...EMPTY_BREAKDOWN.bonus, rules } }),
        );

        expect(view.lines).toEqual([]);
        expect(view.info).not.toBeNull();
        expect(view.empty).toBe("Belum ada konten yang mendapat bonus.");
      });

      it("leaves out the Specific bonus when it is not set, keeping the rule", () => {
        const view = breakdownPopup("bonus", breakdown());

        expect(view.info).toEqual(["Per konten, dipakai tier tertinggi yang tercapai."]);
      });
    });

    it("says the performance bonus is waiting for data, never that it is zero", () => {
      const view = breakdownPopup(
        "bonus",
        breakdown({ bonus: { ...EMPTY_BREAKDOWN.bonus, performance: "waiting" } }),
      );

      expect(view.note).toBe("Bonus performa: Menunggu data");
    });

    it("keeps the waiting note beside the bonuses that are already known", () => {
      const view = breakdownPopup(
        "bonus",
        breakdown({
          bonus: {
            ...EMPTY_BREAKDOWN.bonus,
            lines: [{ kind: "specific", contentId: "c-9", name: "Promo 10.10", amount: 100000 }],
            total: 100000,
            performance: "waiting",
          },
        }),
      );

      expect(view.lines).toHaveLength(1);
      expect(view.note).toBe("Bonus performa: Menunggu data");
    });

    it("has no note once the performance data is in", () => {
      expect(breakdownPopup("bonus", breakdown()).note).toBeNull();
    });
  });

  describe("penalti", () => {
    const view = breakdownPopup(
      "penalty",
      breakdown({
        penalty: {
          lines: [
            {
              contentId: "c-3",
              name: "Evg_3_Rangga_15102026",
              daysLate: 5,
              chargedDays: 3,
              ratePerDay: 50000,
              amount: 150000,
              ongoing: true,
            },
            {
              contentId: "c-4",
              name: "Evg_4_Rangga_22102026",
              daysLate: 1,
              chargedDays: 1,
              ratePerDay: 50000,
              amount: 50000,
              ongoing: false,
            },
          ],
          total: 200000,
        },
      }),
    );

    it("says how many of the days late are charged once the cap is reached, and that it still runs", () => {
      expect(view.lines[0].detail).toBe("Telat 5 hari · dihitung 3 hari × Rp50.000 · berjalan");
    });

    it("leaves out the charged days when every day late is charged", () => {
      expect(view.lines[1].detail).toBe("Telat 1 hari × Rp50.000");
    });

    it("writes each penalty and the total as amounts taken away, in the danger tone", () => {
      expect(view.lines.map((line) => [line.amount, line.tone])).toEqual([
        ["− Rp150.000", "danger"],
        ["− Rp50.000", "danger"],
      ]);
      expect(view.total).toBe("− Rp200.000");
    });

    it("says there is no lateness when there is none", () => {
      expect(breakdownPopup("penalty", breakdown()).empty).toBe("Tidak ada keterlambatan.");
    });
  });

  describe("corner cases", () => {
    it("keeps a line whose content is not known as plain text, with nothing to open", () => {
      const view = breakdownPopup(
        "bonus",
        breakdown({
          bonus: {
            ...EMPTY_BREAKDOWN.bonus,
            lines: [{ kind: "specific", contentId: null, name: "Konten lama", amount: 1000 }],
            total: 1000,
          },
        }),
      );

      expect(view.lines[0].contentId).toBeNull();
      expect(view.lines[0].name).toBe("Konten lama");
    });

    it("gives two lines of one content different keys, as a content can earn two bonuses", () => {
      const view = breakdownPopup(
        "bonus",
        breakdown({
          bonus: {
            ...EMPTY_BREAKDOWN.bonus,
            lines: [
              { kind: "specific", contentId: "c-9", name: "Promo 10.10", amount: 100000 },
              {
                kind: "performance",
                contentId: "c-9",
                name: "Promo 10.10",
                platform: "instagram",
                metric: "views",
                value: 20000,
                tier: 1,
                amount: 50000,
              },
              { kind: "specific", contentId: null, name: "Tanpa id", amount: 1 },
              { kind: "specific", contentId: null, name: "Tanpa id", amount: 1 },
            ],
            total: 150002,
          },
        }),
      );

      const keys = view.lines.map((line) => line.key);
      expect(new Set(keys).size).toBe(keys.length);
    });

    it("shows the invoice's own total, not a sum worked out again in the browser", () => {
      const view = breakdownPopup(
        "extra",
        breakdown({
          extra: {
            lines: [{ contentId: "c-1", name: "Promo", rate: 500000, amount: 500000 }],
            total: 499999,
          },
        }),
      );

      expect(view.total).toBe("Rp499.999");
    });

    it("writes a penalty of no days at all", () => {
      const view = breakdownPopup(
        "penalty",
        breakdown({
          penalty: {
            lines: [
              {
                contentId: "c-1",
                name: "A",
                daysLate: 0,
                chargedDays: 0,
                ratePerDay: 50000,
                amount: 0,
                ongoing: true,
              },
            ],
            total: 0,
          },
        }),
      );

      expect(view.lines[0].detail).toBe("Telat 0 hari × Rp50.000 · berjalan");
      expect(view.lines[0].amount).toBe("− Rp0");
      expect(view.total).toBe("− Rp0");
    });
  });
});

// PBI-32 (32.4): a corrected line says why, for the creator's Rincian (AC 10).
describe("breakdownPopup, a corrected line", () => {
  const CORRECTION = { systemAmount: 150000, reason: "Telat karena server down", correctedAt: "2026-11-25T03:00:00Z" };

  it("carries the reason and the frozen system amount of a corrected penalty line", () => {
    const view = breakdownPopup(
      "penalty",
      breakdown({
        penalty: {
          lines: [
            { contentId: "c-1", name: "Cara lacak paket", daysLate: 5, chargedDays: 3, ratePerDay: 50000, amount: 0, ongoing: false, correction: CORRECTION },
          ],
          total: 0,
        },
      }),
    );

    expect(view.lines[0].correction).toEqual({ reason: "Telat karena server down", systemAmount: "Rp150.000" });
  });

  it("carries the correction of a corrected bonus line too", () => {
    const view = breakdownPopup(
      "bonus",
      breakdown({
        bonus: {
          ...EMPTY_BREAKDOWN.bonus,
          lines: [
            {
              kind: "performance",
              contentId: "c-2",
              name: "Unboxing",
              platform: "tiktok",
              metric: "likes",
              value: 1200,
              tier: 1,
              amount: 25000,
              correction: { ...CORRECTION, systemAmount: 50000 },
            },
          ],
          total: 25000,
        },
      }),
    );

    expect(view.lines[0].correction).toEqual({ reason: "Telat karena server down", systemAmount: "Rp50.000" });
  });

  it("leaves a line at its system amount without one", () => {
    const view = breakdownPopup(
      "penalty",
      breakdown({
        penalty: {
          lines: [{ contentId: "c-1", name: "Cara lacak paket", daysLate: 5, chargedDays: 3, ratePerDay: 50000, amount: 150000, ongoing: false }],
          total: 150000,
        },
      }),
    );

    expect(view.lines[0]).not.toHaveProperty("correction");
  });
});

// PBI-32 (32.3): what Ubah Nominal needs of a line 32.1 can correct: where to send it (a penalty by
// its content, a bonus by content and platform), the amount to start from and the reason it has.
describe("breakdownPopup, a line an admin can correct", () => {
  const PENALTY_LINE = {
    contentId: "c-1",
    name: "Cara lacak paket",
    daysLate: 3,
    chargedDays: 3,
    ratePerDay: 50000,
    amount: 150000,
    ongoing: false,
  };

  it("names a penalty line by its content, from its amount and with no reason yet", () => {
    const view = breakdownPopup("penalty", breakdown({ penalty: { lines: [PENALTY_LINE], total: 150000 } }));

    expect(view.lines[0].movable).toStrictEqual({
      target: { component: "penalty", contentId: "c-1" },
      amount: 150000,
      reason: "",
    });
  });

  it("starts a corrected line from its corrected amount and the reason it stands under", () => {
    const corrected = {
      ...PENALTY_LINE,
      amount: 0,
      correction: { systemAmount: 150000, reason: "Brief berubah", correctedAt: "2026-11-25T03:00:00Z" },
    };
    const view = breakdownPopup("penalty", breakdown({ penalty: { lines: [corrected], total: 0 } }));

    expect(view.lines[0].movable).toMatchObject({ amount: 0, reason: "Brief berubah" });
  });

  it("names a performance bonus line by its content and platform", () => {
    const view = breakdownPopup(
      "bonus",
      breakdown({
        bonus: {
          ...EMPTY_BREAKDOWN.bonus,
          lines: [
            {
              kind: "performance",
              contentId: "c-2",
              name: "Unboxing",
              platform: "tiktok",
              metric: "likes",
              value: 1200,
              tier: 1,
              amount: 25000,
            },
          ],
          total: 25000,
        },
      }),
    );

    expect(view.lines[0].movable).toStrictEqual({
      target: { component: "bonus", contentId: "c-2", platform: "tiktok" },
      amount: 25000,
      reason: "",
    });
  });

  // 32.1 has a route for penalty lines and performance bonus lines of a content, nothing else.
  it("leaves a Specific bonus, a penalty without a content and a fee line with nothing to move", () => {
    const specific = breakdownPopup(
      "bonus",
      breakdown({
        bonus: {
          ...EMPTY_BREAKDOWN.bonus,
          lines: [{ kind: "specific", contentId: "c-9", name: "Promo 10.10", amount: 100000 }],
          total: 100000,
        },
      }),
    );
    const untraced = breakdownPopup(
      "penalty",
      breakdown({ penalty: { lines: [{ ...PENALTY_LINE, contentId: null }], total: 150000 } }),
    );
    const extra = breakdownPopup(
      "extra",
      breakdown({ extra: { lines: [{ contentId: "c-3", name: "Haul", rate: 75000, amount: 75000 }], total: 75000 } }),
    );

    expect(specific.lines[0]).not.toHaveProperty("movable");
    expect(untraced.lines[0]).not.toHaveProperty("movable");
    expect(extra.lines[0]).not.toHaveProperty("movable");
  });
});
