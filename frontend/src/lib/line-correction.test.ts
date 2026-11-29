import {
  AMOUNT_INVALID,
  AMOUNT_REQUIRED,
  AMOUNT_TOO_LARGE,
  canCorrectLines,
  lineCorrectionBody,
  limitReason,
  REASON_TOO_LONG,
  REASON_REQUIRED,
  validateLineCorrection,
  type LineCorrectionDraft,
} from "./line-correction";

function draft(over: Partial<LineCorrectionDraft> = {}): LineCorrectionDraft {
  return {
    amount: "50000",
    reason: "Konten dikirim tepat waktu, keterlambatan dari sistem",
    ...over,
  };
}

describe("validateLineCorrection", () => {
  it("says a new amount left blank is required, in the prototype's words", () => {
    expect(validateLineCorrection(draft({ amount: "" }))).toStrictEqual({
      amount: AMOUNT_REQUIRED,
    });
    expect(AMOUNT_REQUIRED).toBe("Nominal wajib diisi");
  });

  it("reads an amount of spaces alone as left blank, not as a wrong number", () => {
    expect(validateLineCorrection(draft({ amount: "   " }))).toStrictEqual({
      amount: AMOUNT_REQUIRED,
    });
  });

  // 0 is how Hapus dari Penalti / Hapus dari Bonus takes a line out of the total (AC 2).
  it.each(["0", "1", "50000", " 50000 "])(
    "takes %j, a whole number of rupiah, 0 or more",
    (amount) => {
      expect(validateLineCorrection(draft({ amount }))).toStrictEqual({});
    },
  );

  // Each of these Number() would read as something the admin did not mean, or not at all:
  // "50.000" as 50, "1e5" as 100000, "0x10" as 16. Only plain digits pass.
  it.each([
    "-1",
    "-0",
    "1.5",
    "12,5",
    "50.000",
    "1e5",
    "0x10",
    "Rp50000",
    "abc",
    "007",
    "00",
    "５",
  ])("refuses %j in the backend's words", (amount) => {
    expect(validateLineCorrection(draft({ amount }))).toStrictEqual({
      amount: AMOUNT_INVALID,
    });
    expect(AMOUNT_INVALID).toBe("Nominal harus angka bulat, 0 atau lebih");
  });

  it("takes Rp10.000.000, the most one line may be corrected to", () => {
    expect(validateLineCorrection(draft({ amount: "10000000" }))).toStrictEqual(
      {},
    );
  });

  // Past 2^53 Number() rounds, and past ~1e308 it is Infinity; both still read above the limit,
  // so a huge amount can never round down into one that passes.
  it.each([
    { name: "one rupiah over", amount: "10000001" },
    { name: "the 11 digits the field holds", amount: "99999999999" },
    { name: "2^53 + 1, which Number() rounds", amount: "9007199254740993" },
    {
      name: "400 digits, which Number() reads as Infinity",
      amount: "9".repeat(400),
    },
  ])(
    "refuses $name, past Rp10.000.000, in the backend's words",
    ({ amount }) => {
      expect(validateLineCorrection(draft({ amount }))).toStrictEqual({
        amount: AMOUNT_TOO_LARGE,
      });
      expect(AMOUNT_TOO_LARGE).toBe("Nominal maksimal Rp10.000.000");
    },
  );

  // The backend trims the reason before it checks it, so spaces alone are no reason at all.
  it.each(["", "   ", "\n\t "])(
    "says a reason left blank is required (%j), in the backend's words",
    (reason) => {
      expect(validateLineCorrection(draft({ reason }))).toStrictEqual({
        reason: REASON_REQUIRED,
      });
      expect(REASON_REQUIRED).toBe("Alasan wajib diisi");
    },
  );

  // The backend counts Array.from(reason.trim()): Unicode code points, not the UTF-16 units
  // .length counts ("😀".length is 2) and not what a reader sees as one ("👍🏽" is two points).
  it.each([
    { name: "500 letters", reason: "a".repeat(500) },
    { name: "500 emoji, 1000 UTF-16 units", reason: "😀".repeat(500) },
    { name: "250 toned thumbs, 500 code points", reason: "👍🏽".repeat(250) },
    { name: "500 letters inside spaces", reason: `  ${"a".repeat(500)}\n` },
  ])("takes $name as within 500 characters", ({ reason }) => {
    expect(validateLineCorrection(draft({ reason }))).toStrictEqual({});
  });

  it.each([
    { name: "501 letters", reason: "a".repeat(501) },
    { name: "501 emoji", reason: "😀".repeat(501) },
    { name: "251 toned thumbs, 502 code points", reason: "👍🏽".repeat(251) },
  ])("refuses $name in the backend's words", ({ reason }) => {
    expect(validateLineCorrection(draft({ reason }))).toStrictEqual({
      reason: REASON_TOO_LONG,
    });
    expect(REASON_TOO_LONG).toBe("Alasan maksimal 500 karakter");
  });

  it("names every field that needs fixing at once, so the form shows them together", () => {
    expect(
      validateLineCorrection(draft({ amount: "", reason: " " })),
    ).toStrictEqual({
      amount: AMOUNT_REQUIRED,
      reason: REASON_REQUIRED,
    });
  });
});

describe("lineCorrectionBody", () => {
  it("reads the typed amount as a number and trims the reason, as the API takes them", () => {
    expect(
      lineCorrectionBody({
        amount: " 75000 ",
        reason: "  Telat karena brief berubah  ",
      }),
    ).toStrictEqual({ amount: 75000, reason: "Telat karena brief berubah" });
  });

  // Who corrected it, when, and the system amount stay the server's to set (32.1, AC 3).
  it("sends nothing but the amount and the reason, whatever else a caller hands in", () => {
    const crafted = {
      amount: "0",
      reason: "Hapus",
      systemAmount: 1,
      actorId: "someone-else",
    } as LineCorrectionDraft;

    expect(lineCorrectionBody(crafted)).toStrictEqual({
      amount: 0,
      reason: "Hapus",
    });
  });
});

// 32.1's assertCanCorrectLines: open on a Final invoice only (AC 1, 5, 12).
describe("canCorrectLines", () => {
  it("lets the lines of a Final invoice move", () => {
    expect(canCorrectLines("finalized")).toBe(true);
  });

  it.each([
    "accruing",
    "creator_acked",
    "payment_uploaded",
    "paid",
    "cancelled",
  ] as const)("keeps the lines of a %s invoice where they are", (status) => {
    expect(canCorrectLines(status)).toBe(false);
  });
});

// The Alasan field keeps what is typed or pasted within 500 characters, counted as 32.1 counts
// them (Array.from): code points, not the UTF-16 units a browser's maxLength counts.
describe("limitReason", () => {
  it.each([
    { name: "nothing", reason: "" },
    { name: "500 letters", reason: "a".repeat(500) },
    { name: "500 emoji, 1000 UTF-16 units", reason: "😀".repeat(500) },
    { name: "250 toned thumbs, 500 code points", reason: "👍🏽".repeat(250) },
  ])("keeps $name as typed", ({ reason }) => {
    expect(limitReason(reason)).toBe(reason);
  });

  it.each([
    { name: "501 letters", reason: "a".repeat(501), kept: "a".repeat(500) },
    {
      name: "a paste of 600 emoji",
      reason: "😀".repeat(600),
      kept: "😀".repeat(500),
    },
    {
      name: "251 toned thumbs",
      reason: "👍🏽".repeat(251),
      kept: "👍🏽".repeat(250),
    },
  ])(
    "cuts $name at the 500th code point, never inside one",
    ({ reason, kept }) => {
      expect(limitReason(reason)).toBe(kept);
      expect(Array.from(limitReason(reason))).toHaveLength(500);
    },
  );

  // A toned emoji is two code points; when only one fits, 32.1 counts it as the 500th and the
  // tone is the 501st, so the cut keeps the thumb and drops its tone, as the backend would count.
  it("keeps the thumb and drops its tone when only one of its two code points fits", () => {
    expect(limitReason("a" + "👍🏽".repeat(250))).toBe(
      "a" + "👍🏽".repeat(249) + "👍",
    );
  });
});
