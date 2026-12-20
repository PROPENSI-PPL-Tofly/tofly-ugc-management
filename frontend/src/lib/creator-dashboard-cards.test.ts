import {
  earningsLabel,
  periodLabel,
  readCreatorDashboardCards,
  sentLabel,
  type CreatorDashboardCards,
} from "./creator-dashboard-cards";

const GOOD: CreatorDashboardCards = {
  period: { startDate: "2026-10-01", endDate: "2026-12-31" },
  sent: 3,
  quota: 6,
  earningsEstimate: 12_400_000,
  paymentsHref: "/creator/payments",
};

// PBI-24 AC 11-12: GET /me/dashboard as the creator's two cards read it.
describe("readCreatorDashboardCards", () => {
  it("keeps an answer in the shape the backend sends", () => {
    expect(readCreatorDashboardCards(GOOD)).toEqual(GOOD);
  });

  it("keeps a creator without a current contract", () => {
    expect(
      readCreatorDashboardCards({
        ...GOOD,
        period: null,
        sent: 0,
        quota: 0,
        earningsEstimate: 0,
      }),
    ).toEqual({
      ...GOOD,
      period: null,
      sent: 0,
      quota: 0,
      earningsEstimate: 0,
    });
  });

  // OWASP A10:2025: an answer the page cannot trust is refused whole, never shown as zeros.
  it.each([
    ["no answer", null],
    ["a list", [GOOD]],
    ["a count that is not a whole number", { ...GOOD, sent: 2.5 }],
    ["a negative quota", { ...GOOD, quota: -1 }],
    ["a count sent as text", { ...GOOD, sent: "3" }],
    ["an estimate that is not a number", { ...GOOD, earningsEstimate: Number.NaN }],
    ["a negative estimate", { ...GOOD, earningsEstimate: -5 }],
    ["a period without its end", { ...GOOD, period: { startDate: "2026-10-01" } }],
    ["a period day that is not a calendar day", { ...GOOD, period: { startDate: "2026-10-01", endDate: "besok" } }],
  ])("refuses %s", (_case, raw) => {
    expect(readCreatorDashboardCards(raw)).toBeNull();
  });

  // OWASP A01:2025: the earnings card only ever leads within the app, whatever the answer says.
  it.each(["https://evil.example/creator/payments", "//evil.example", "/\\evil.example", "javascript:alert(1)", "", 42])(
    "leads to Pembayaran instead of %s",
    (href) => {
      expect(readCreatorDashboardCards({ ...GOOD, paymentsHref: href })?.paymentsHref).toBe("/creator/payments");
    },
  );

  it("follows another page of the app the backend names", () => {
    expect(
      readCreatorDashboardCards({
        ...GOOD,
        paymentsHref: "/creator/payments?tab=berjalan",
      })?.paymentsHref,
    ).toBe("/creator/payments?tab=berjalan");
  });
});

describe("card wording", () => {
  it("counts content sent against the quota", () => {
    expect(sentLabel(GOOD)).toBe("3/6");
  });

  it("names the period from its first to its last day", () => {
    expect(periodLabel(GOOD)).toBe("1 Okt 2026 – 31 Des 2026");
  });

  it("shows the estimate in short form beside its full value (AC 13)", () => {
    expect(earningsLabel(GOOD)).toEqual({
      short: "Rp12,4 jt",
      full: "Rp12.400.000",
    });
  });

  // AC 13: an empty value is a dash, not a zero that claims something was counted.
  it("shows dashes while there is no current contract", () => {
    const none = {
      ...GOOD,
      period: null,
      sent: 0,
      quota: 0,
      earningsEstimate: 0,
    };

    expect(sentLabel(none)).toBe("—");
    expect(periodLabel(none)).toBe("Belum ada kontrak aktif");
    expect(earningsLabel(none)).toEqual({ short: "—", full: "—" });
  });
});
