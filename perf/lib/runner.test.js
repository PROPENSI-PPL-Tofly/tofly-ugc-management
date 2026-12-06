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

  it("reports an export that named no file as a problem", async () => {
    const [result] = await collectRun({
      fetchImpl: stubFetch(200, {}),
      plans: [bulkExportPlan(BASE, [10])],
      cookie: "s=1",
    });

    assert.equal(result.filename, null);
    assert.ok(result.problems.some((p) => p.includes("export did not name a file")));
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

  it("judges a resilience probe by its expected status, not by 200", async () => {
    const probe = [
      {
        method: "GET",
        url: `${BASE}/admin/dashboard`,
        tags: { flow: "resilience", endpoint: "admin_dashboard" },
        expect: { status: [401, 403] },
      },
    ];

    const denied = await collectRun({
      fetchImpl: stubFetch(401, {}),
      plans: [probe],
      cookie: "s=1",
    });
    assert.deepEqual(denied[0].problems, []);

    const leaked = await collectRun({
      fetchImpl: stubFetch(200, {}),
      plans: [probe],
      cookie: "s=1",
    });
    assert.ok(leaked[0].problems.some((p) => p.includes("status 200")));
  });

  it("treats a body that is not JSON as absent rather than crashing", async () => {
    const notJson = async () => ({
      status: 200,
      headers: {},
      text: async () => "<html>oops</html>",
    });

    const results = await collectRun({
      fetchImpl: notJson,
      plans: [dashboardAdminPlan(BASE)],
      cookie: "s=1",
    });
    // A dashboard answer that is not JSON has no KPIs to read, so it is named as a problem.
    assert.ok(results[0].problems.some((p) => p.includes("not an object")));
  });

  it("runs a plain read with no expectation as just its status", async () => {
    const plain = [
      {
        method: "GET",
        url: `${BASE}/contents`,
        tags: { flow: "calendar_burst", endpoint: "content_list" },
      },
    ];

    const results = await collectRun({
      fetchImpl: stubFetch(200, GOOD_BODY),
      plans: [plain],
      cookie: "s=1",
    });
    assert.deepEqual(results[0].problems, []);
    assert.equal(results[0].filename, null);
  });

  it("names a non-200 on an expected-200 request as a problem", async () => {
    const results = await collectRun({
      fetchImpl: stubFetch(500, GOOD_BODY),
      plans: [dashboardAdminPlan(BASE)],
      cookie: "s=1",
    });
    assert.ok(results[0].problems.some((p) => p.includes("status 500")));
  });
});
