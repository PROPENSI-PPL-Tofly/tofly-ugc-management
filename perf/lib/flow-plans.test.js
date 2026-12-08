import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BDD_EXPECTATIONS,
  bulkExportPlan,
  calendarBurstPlan,
  dashboardAdminPlan,
  dashboardCreatorPlan,
  resiliencePlan,
} from "./flow-plans.js";

const BASE = "http://127.0.0.1:3001";

describe("the dashboard flows", () => {
  it("asks for the 3, 6 and 12-month dashboards so every range is measured", () => {
    const plan = dashboardAdminPlan(BASE);

    assert.equal(plan.length, 3);
    const ranges = plan.map((r) => new URL(r.url).searchParams.get("range"));
    assert.deepEqual(ranges, ["3", "6", "12"]);
    for (const request of plan) {
      assert.equal(request.tags.flow, "dashboard_admin");
      assert.equal(request.expect.kind, "dashboard");
    }
  });

  it("asks for the creator dashboard once, tagged to its own endpoint", () => {
    const [request] = dashboardCreatorPlan(BASE);

    assert.equal(request.tags.flow, "dashboard_creator");
    assert.ok(request.url.endsWith("/me/dashboard"));
    assert.equal(request.expect.kind, "dashboard");
  });

  it("names every KPI the BDD flow must see and the field a zero denominator leaves out", () => {
    assert.equal(BDD_EXPECTATIONS.kpis.length, 6);
    assert.ok(BDD_EXPECTATIONS.kpis.includes("totalSpending"));
    assert.ok(BDD_EXPECTATIONS.nullAllowed.includes("previous"));
  });
});

describe("the bulk export flow", () => {
  it("posts one export per id count and says how many ids each body carries", () => {
    const plan = bulkExportPlan(BASE, [10, 25, 50]);

    assert.equal(plan.length, 3);
    plan.forEach((request, index) => {
      const body = JSON.parse(request.body);
      assert.equal(request.method, "POST");
      assert.equal(request.tags.flow, "bulk_export");
      assert.equal(body.invoiceIds.length, [10, 25, 50][index]);
      assert.equal(request.expect.idCount, [10, 25, 50][index]);
    });
  });
});

describe("the calendar burst flow", () => {
  it("fires one page fetch per page the frontend opens, all tagged to the calendar flow", () => {
    const plan = calendarBurstPlan(BASE, 19);

    assert.equal(plan.length, 19);
    for (const request of plan) {
      assert.equal(request.tags.flow, "calendar_burst");
      assert.equal(request.method, "GET");
    }
  });
});

describe("the resilience probes", () => {
  it("probes the dashboard with no session and expects the auth boundary to hold", () => {
    const [probe] = resiliencePlan(BASE);

    assert.equal(probe.auth, false);
    assert.deepEqual(probe.expect.status, [401, 403]);
  });

  it("probes an oversized export and expects the limit to hold under concurrency", () => {
    const [, probe] = resiliencePlan(BASE);

    const body = JSON.parse(probe.body);
    assert.equal(body.invoiceIds.length, 51);
    assert.deepEqual(probe.expect.status, [422]);
  });
});
