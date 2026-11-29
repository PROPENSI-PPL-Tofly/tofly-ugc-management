import {
  AMOUNT_REQUIRED,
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
    expect(validateLineCorrection(draft({ amount: "" }))).toEqual({
      amount: AMOUNT_REQUIRED,
    });
    expect(AMOUNT_REQUIRED).toBe("Nominal wajib diisi");
  });
});
