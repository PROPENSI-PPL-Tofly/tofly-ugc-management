import { lineChangeEvents, readLineChanges, type LineChange } from "./line-change";

const PENALTY_LINE = {
  contentId: "c-1",
  contentName: "Evg_1_Kirana",
  amount: 0,
  basis: { daysLate: 5 },
};

const CORRECTED = {
  action: "corrected",
  oldAmount: 150000,
  newAmount: 0,
  reason: "Telat karena server down",
  actorName: "Sinta Dewi",
  at: "2026-11-25T03:00:00.000Z",
};

const REVERTED = {
  action: "reverted",
  oldAmount: 0,
  newAmount: 150000,
  reason: null,
  actorName: "Sinta Dewi",
  at: "2026-11-26T03:00:00.000Z",
};

// PBI-32 (AC 8): every correction and revert of a penalty or bonus line, as Aktivitas tells it.
describe("readLineChanges", () => {
  it("reads every correction and revert of a line, naming its content", () => {
    expect(readLineChanges("penalty", [{ ...PENALTY_LINE, corrections: [CORRECTED, REVERTED] }])).toEqual([
      {
        id: "line-penalty-c-1--0",
        part: "penalty",
        name: "Evg_1_Kirana",
        platform: null,
        action: "corrected",
        oldAmount: 150000,
        newAmount: 0,
        reason: "Telat karena server down",
        actorName: "Sinta Dewi",
        at: "2026-11-25T03:00:00.000Z",
      },
      expect.objectContaining({ id: "line-penalty-c-1--1", action: "reverted", reason: null }),
    ]);
  });

  it("names a bonus line's platform, since a content earns one per platform", () => {
    const [change] = readLineChanges("bonus", [
      { ...PENALTY_LINE, basis: { platform: "tiktok" }, corrections: [CORRECTED] },
    ]);

    expect(change).toMatchObject({ id: "line-bonus-c-1-tiktok-0", platform: "tiktok" });
  });

  it("reads the creator's answer, which names no admin, as no one", () => {
    const unnamed: Record<string, unknown> = { ...CORRECTED };
    delete unnamed.actorName;
    const [change] = readLineChanges("penalty", [{ ...PENALTY_LINE, corrections: [unnamed] }]);

    expect(change.actorName).toBeNull();
  });

  it("reads none from a line nobody changed", () => {
    expect(readLineChanges("penalty", [PENALTY_LINE])).toEqual([]);
  });

  // A broken entry costs its line, not the page (OWASP A08:2025).
  it.each([
    null,
    "x",
    { ...CORRECTED, action: "created" },
    { ...CORRECTED, oldAmount: "150000" },
    { ...CORRECTED, newAmount: Number.NaN },
    { ...CORRECTED, reason: 3 },
    { ...CORRECTED, reason: null },
    { ...CORRECTED, at: "nanti" },
  ])("leaves out %j", (entry) => {
    expect(readLineChanges("penalty", [{ ...PENALTY_LINE, corrections: [entry, CORRECTED] }])).toHaveLength(1);
  });

  it("reads no list as none", () => {
    expect(readLineChanges("penalty", [{ ...PENALTY_LINE, corrections: "x" }])).toEqual([]);
  });
});

describe("lineChangeEvents", () => {
  const change = (overrides: Partial<LineChange> = {}): LineChange => ({
    id: "line-penalty-c-1--0",
    part: "penalty",
    name: "Evg_1_Kirana",
    platform: null,
    action: "corrected",
    oldAmount: 150000,
    newAmount: 0,
    reason: "Telat karena server down",
    actorName: "Sinta Dewi",
    at: "2026-11-25T03:00:00.000Z",
    ...overrides,
  });

  it("tells a correction with both amounts, who and why", () => {
    expect(lineChangeEvents([change()])).toEqual([
      {
        kind: "event",
        id: "line-penalty-c-1--0",
        text: "Penalti Evg_1_Kirana diubah Rp150.000 → Rp0 · Sinta Dewi. Alasan: Telat karena server down",
        at: "2026-11-25T03:00:00.000Z",
      },
    ]);
  });

  it("names a bonus line with its platform", () => {
    const [entry] = lineChangeEvents([
      change({ part: "bonus", platform: "instagram", oldAmount: 500000, newAmount: 250000, actorName: null }),
    ]);

    expect(entry.text).toBe(
      "Bonus Instagram Evg_1_Kirana diubah Rp500.000 → Rp250.000 · Admin. Alasan: Telat karena server down",
    );
  });

  it("tells a revert as the line going back to the system's amount", () => {
    const [entry] = lineChangeEvents([change({ action: "reverted", oldAmount: 0, newAmount: 150000, reason: null })]);

    expect(entry.text).toBe("Penalti Evg_1_Kirana dikembalikan ke hitungan sistem Rp0 → Rp150.000 · Sinta Dewi");
  });
});

describe("lineChangeEvents for a bonus with no platform", () => {
  it("names a bonus line by its content alone when it has no platform", () => {
    const [entry] = lineChangeEvents([
      {
        id: "line-bonus-c-1--0",
        part: "bonus",
        name: "Evg_1_Kirana",
        platform: null,
        action: "corrected",
        oldAmount: 150000,
        newAmount: 0,
        reason: null,
        actorName: null,
        at: "2026-11-25T03:00:00.000Z",
      },
    ]);

    expect(entry.text.startsWith("Bonus Evg_1_Kirana diubah")).toBe(true);
  });
});
