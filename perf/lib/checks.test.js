import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dashboardProblems, exportFilename, parseContentDisposition } from "./checks.js";

const KPIS = {
  totalSpending: { value: 41250000, previous: 36700000 },
  unpaidAmount: { value: 6800000, previous: 0 },
  totalViews: { value: 1284500, previous: 1102300 },
  costPer1000Views: { value: 32113.6, previous: 33294 },
  onTimeRate: { value: 86.4, previous: 88.1 },
  engagementRate: { value: 5.12, previous: null },
};

const BODY = {
  kpis: KPIS,
  charts: { spending: [], views: [], onTime: [] },
  creators: [],
  missingViewLinks: 3,
};

describe("the dashboard answer", () => {
  it("accepts a complete answer with every KPI present", () => {
    assert.deepEqual(dashboardProblems(BODY), []);
  });

  it("keeps a null on a zero denominator instead of calling it a problem", () => {
    // engagementRate.previous is null in BODY: a rate with no previous window reads "—", and
    // the validator must not demand a number the API can honestly leave out.
    assert.deepEqual(dashboardProblems(BODY), []);
  });

  it("names the field that is missing or unusable rather than the whole body", () => {
    const missing = { ...BODY, kpis: { ...KPIS, totalSpending: undefined } };
    assert.ok(dashboardProblems(missing).some((p) => p.includes("totalSpending")));

    const halfRead = { ...BODY, kpis: { ...KPIS, totalViews: { value: "1284500" } } };
    assert.ok(dashboardProblems(halfRead).some((p) => p.includes("totalViews")));
  });

  it("refuses a body that is not an object at all", () => {
    assert.ok(dashboardProblems(null).length > 0);
    assert.ok(dashboardProblems("nope").length > 0);
    assert.ok(dashboardProblems({}).length > 0);
  });

  it("wants missingViewLinks to be a whole number of links", () => {
    assert.ok(dashboardProblems({ ...BODY, missingViewLinks: 2.5 }).length > 0);
    assert.ok(dashboardProblems({ ...BODY, missingViewLinks: "3" }).length > 0);
    assert.deepEqual(dashboardProblems({ ...BODY, missingViewLinks: 0 }), []);
  });
});

describe("the export's filename", () => {
  it("reads a quoted filename", () => {
    assert.equal(
      parseContentDisposition('attachment; filename="Rekap_Invoice_20261121.xlsx"'),
      "Rekap_Invoice_20261121.xlsx",
    );
  });

  it("prefers the RFC 5987 name and decodes it", () => {
    assert.equal(
      parseContentDisposition(
        "attachment; filename=\"fallback.xlsx\"; filename*=UTF-8''Rekap%20Invoice.xlsx",
      ),
      "Rekap Invoice.xlsx",
    );
    assert.equal(
      parseContentDisposition("attachment; filename*=UTF-8''Rekap_Invoice_20261121.xlsx"),
      "Rekap_Invoice_20261121.xlsx",
    );
  });

  it("falls back to a null name rather than inventing one when the header is absent", () => {
    assert.equal(parseContentDisposition(undefined), null);
    assert.equal(parseContentDisposition("attachment"), null);
    assert.equal(parseContentDisposition(""), null);
  });

  it("reads the header out of a response's header map, case-insensitively", () => {
    assert.equal(
      exportFilename({ "content-disposition": "attachment; filename=\"a.zip\"" }),
      "a.zip",
    );
    assert.equal(exportFilename({}), null);
    assert.equal(exportFilename(null), null);
  });
});
