import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectRun } from "./runner.js";
import { dashboardAdminPlan, bulkExportPlan } from "./flow-plans.js";

const BASE = "http://stub";
const GOOD_BODY = {
  kpis: {
    totalSpending: { value: 1, previous: 2 },
    unpaidAmount: { value: 3, previous: 0 },
    totalViews: { value: 4, previous: 5 },
    costPer1000Views: { value: 6, previous: 7 },
    onTimeRate: { value: 8, previous: 9 },
    engagementRate: { value: 10, previous: null },
  },
  missingViewLinks: 3,
};

function stubFetch(status, body, headers = {}) {
  return async () => ({
    status,
    headers,
    text: async () => JSON.stringify(body),
  });
}

describe("collecting a run over HTTP", () => {
  it("records one result per planned request with its tags and status", async () => {
    const results = await collectRun({
      fetchImpl: stubFetch(200, GOOD_BODY),
      plans: [dashboardAdminPlan(BASE)],
      cookie: "s=1",
    });

    assert.equal(results.length, 3);
    assert.deepEqual(
      results.map((r) => r.tags.endpoint),
      ["admin_dashboard", "admin_dashboard", "admin_dashboard"],
    );
    for (const result of results) assert.equal(result.status, 200);
  });

  it("sees a complete body as no problem and a half-read one as a named problem", async () => {
    const good = await collectRun({
      fetchImpl: stubFetch(200, GOOD_BODY),
      plans: [dashboardAdminPlan(BASE)],
      cookie: "s=1",
    });
    for (const result of good) assert.deepEqual(result.problems, []);

    const halfRead = { ...GOOD_BODY, kpis: { ...GOOD_BODY.kpis, totalViews: undefined } };
    const bad = await collectRun({
      fetchImpl: stubFetch(200, halfRead),
      plans: [dashboardAdminPlan(BASE)],
      cookie: "s=1",
    });
    assert.ok(bad[0].problems.some((p) => p.includes("totalViews")));
  });

  it("reads an export's filename out of the response headers", async () => {
    const [result] = await collectRun({
      fetchImpl: stubFetch(200, {}, { "content-disposition": 'attachment; filename="Rekap.zip"' }),
      plans: [bulkExportPlan(BASE, [10])],
      cookie: "s=1",
    });

    assert.equal(result.filename, "Rekap.zip");
    assert.deepEqual(result.problems, []);
  });

  it("reports the cookie it sent so a run can prove it was authenticated", async () => {
    let seenCookie;
    const fetchImpl = async (_url, init) => {
      seenCookie = init.headers.cookie;
      return { status: 200, headers: {}, text: async () => JSON.stringify(GOOD_BODY) };
    };

    await collectRun({ fetchImpl, plans: [dashboardAdminPlan(BASE)], cookie: "__session=abc" });
    assert.equal(seenCookie, "__session=abc");
  });
});
