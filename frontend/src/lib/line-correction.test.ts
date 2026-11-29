import {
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
