import {
  AMOUNT_INVALID,
  AMOUNT_REQUIRED,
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

  it("names every field that needs fixing at once, so the form shows them together", () => {
    expect(
      validateLineCorrection(draft({ amount: "", reason: " " })),
    ).toStrictEqual({
      amount: AMOUNT_REQUIRED,
      reason: REASON_REQUIRED,
    });
  });
});
