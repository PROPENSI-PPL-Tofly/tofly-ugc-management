import { adjustmentChangeEvents, readAdjustmentChanges } from "./adjustment-change";

const EDITED = {
  id: "change-1",
  action: "updated",
  oldAmount: 200_000,
  newAmount: -150_000,
  reason: "Salah hitung bonus",
  actorName: "rina@example.com",
  createdAt: "2026-11-25T03:00:00.000Z",
};
const DELETED = {
  id: "change-2",
  action: "deleted",
  oldAmount: -50_000,
  newAmount: null,
  reason: "Potongan revisi ulang",
  actorName: "Rina",
  createdAt: "2026-11-26T03:00:00.000Z",
};

// PBI-32 (32.4): every edit and delete of an adjustment, as 32.2's answers are assumed to list
// them until 32.2 is merged (AC 8).
describe("readAdjustmentChanges", () => {
  it("reads each edit and delete the API lists", () => {
    expect(readAdjustmentChanges([EDITED, DELETED])).toEqual([EDITED, DELETED]);
  });

  it("reads the creator's copy, which names no admin", () => {
    expect(readAdjustmentChanges([{ ...EDITED, actorName: undefined }])).toEqual([{ ...EDITED, actorName: null }]);
  });

  // An answer from before 32.2 lists none; a broken entry costs its line, not the page.
  it.each([
    undefined,
    null,
    "x",
    [
      null,
      7,
      {},
      { ...EDITED, id: 1 },
      { ...EDITED, action: "created" },
      { ...EDITED, oldAmount: "200000" },
      { ...EDITED, newAmount: null },
      { ...DELETED, newAmount: 10 },
      { ...EDITED, reason: 5 },
      { ...EDITED, createdAt: "nanti" },
    ],
  ])("reads nothing from %j", (raw) => {
    expect(readAdjustmentChanges(raw)).toEqual([]);
  });
});

describe("adjustmentChangeEvents", () => {
  // AC 8: each edit and each delete says who, when, the amounts and why.
  it("words an edit and a delete as the prototype does, naming the admin and the reason", () => {
    expect(adjustmentChangeEvents(readAdjustmentChanges([EDITED, DELETED]))).toEqual([
      {
        kind: "event",
        id: "adjustment-change-1",
        text: "Penyesuaian diubah +Rp200.000 → −Rp150.000 · rina@example.com. Alasan: Salah hitung bonus",
        at: "2026-11-25T03:00:00.000Z",
      },
      {
        kind: "event",
        id: "adjustment-change-2",
        text: "Penyesuaian −Rp50.000 dihapus · Rina. Alasan: Potongan revisi ulang",
        at: "2026-11-26T03:00:00.000Z",
      },
    ]);
  });

  it("says Admin where no admin is named, as the creator reads it", () => {
    expect(adjustmentChangeEvents([{ ...DELETED, action: "deleted", actorName: null }])[0].text).toBe(
      "Penyesuaian −Rp50.000 dihapus · Admin. Alasan: Potongan revisi ulang",
    );
  });

  it("adds nothing to an invoice without changes", () => {
    expect(adjustmentChangeEvents(undefined)).toEqual([]);
  });
});
