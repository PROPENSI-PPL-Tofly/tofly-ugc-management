import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { collectRun } from "../lib/runner.js";
import { renderReport, thresholdsFailed } from "../lib/summary.js";
import {
  bulkExportPlan,
  calendarBurstPlan,
  dashboardAdminPlan,
  dashboardCreatorPlan,
} from "../lib/flow-plans.js";

// The pure layer proven to compose over real HTTP: a stub backend serves every endpoint the
// suite targets, the plans drive real requests, the checks judge real bodies, and the report
// renders. This is the end-to-end proof that the suite measures something real — before k6 runs.

const GOOD_BODY = {
  kpis: {
    totalSpending: { value: 41250000, previous: 36700000 },
    unpaidAmount: { value: 6800000, previous: 0 },
    totalViews: { value: 1284500, previous: 1102300 },
    costPer1000Views: { value: 32113.6, previous: 33294 },
    onTimeRate: { value: 86.4, previous: 88.1 },
    engagementRate: { value: 5.12, previous: null },
  },
  missingViewLinks: 3,
};

let server;
let base;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://stub");
    res.setHeader("content-type", "application/json");

    if (url.pathname === "/admin/dashboard" || url.pathname === "/me/dashboard") {
      res.end(JSON.stringify(GOOD_BODY));
    } else if (url.pathname === "/invoices/bulk-export") {
      res.setHeader("content-disposition", 'attachment; filename="Rekap_Invoice.xlsx"');
      res.end(JSON.stringify({}));
    } else if (url.pathname === "/contents") {
      res.end(JSON.stringify({ items: [], page: Number(url.searchParams.get("page") || 1) }));
    } else {
      res.statusCode = 404;
      res.end(JSON.stringify({ message: "not found" }));
    }
  });
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

describe("the perf suite end to end against a real backend", () => {
  it("drives every plan over real HTTP with no problem and an export filename", async () => {
    const results = await collectRun({
      fetchImpl: fetch,
      plans: [
        dashboardAdminPlan(base),
        dashboardCreatorPlan(base),
        bulkExportPlan(base, [10]),
        calendarBurstPlan(base, 3),
      ],
      cookie: "__session=stub",
    });

    const problems = results.flatMap((result) => result.problems);
    assert.deepEqual(problems, []);
    assert.ok(results.some((result) => result.filename === "Rekap_Invoice.xlsx"));
    assert.ok(results.length >= 3 + 1 + 1 + 3);
  });

  it("renders a report from those results with the endpoints named", async () => {
    const results = await collectRun({
      fetchImpl: fetch,
      plans: [dashboardAdminPlan(base)],
      cookie: "__session=stub",
    });

    const rows = results.map((result) => ({
      endpoint: result.tags.endpoint,
      requests: 1,
      rps: 1,
      avg: 5,
      med: 5,
      p95: 9,
      p99: 12,
      max: 20,
      httpFailed: result.status === 200 ? 0 : 1,
      checksPassed: result.problems.length === 0 ? 1 : 0,
    }));

    const report = renderReport(
      {
        label: "e2e-stub",
        finished: new Date().toISOString(),
        runtimeSeconds: 1,
        k6Version: "stub",
        gitSha: "local",
        env: "test",
        dataset: "stub",
      },
      rows,
      thresholdsFailed({}),
    );

    assert.ok(report.includes("admin_dashboard"));
    assert.ok(report.includes("Thresholds failed: none"));
    assert.ok(report.includes("100.00%"));
  });
});
