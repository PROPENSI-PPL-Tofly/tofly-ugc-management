import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBudgets, resolveBudget, shouldEnforce } from "./budgets.js";

const BUDGETS = {
  local: {
    "load-100000": {
      dashboard_admin: { p95: 600 },
      bulk_export: { p95: 8000 },
    },
  },
  "github-actions": {},
};

describe("the latency budgets", () => {
  it("resolves a p95 for a calibrated machine class and profile size", () => {
    assert.equal(resolveBudget(BUDGETS, "local", "load", 100000, "dashboard_admin"), 600);
    assert.equal(resolveBudget(BUDGETS, "local", "load", 100000, "bulk_export"), 8000);
  });

  it("reads an uncalibrated machine class as no budget, not as zero", () => {
    assert.equal(
      resolveBudget(BUDGETS, "github-actions", "load", 100000, "dashboard_admin"),
      null,
    );
    assert.equal(resolveBudget(BUDGETS, "local", "soak", 100000, "dashboard_admin"), null);
    assert.equal(resolveBudget(BUDGETS, "local", "load", 100000, "calendar_burst"), null);
  });

  it("enforces a budget only when asked and only once one is calibrated", () => {
    assert.equal(
      shouldEnforce({ enforceFlag: "true", budget: 600 }),
      true,
    );
    // A runner with no calibrated budget must never fail a run on a number nobody measured.
    assert.equal(
      shouldEnforce({ enforceFlag: "true", budget: null }),
      false,
    );
    assert.equal(
      shouldEnforce({ enforceFlag: "false", budget: 600 }),
      false,
    );
    assert.equal(shouldEnforce({ enforceFlag: undefined, budget: 600 }), false);
  });

  it("refuses a negative budget and a malformed file rather than trusting them", () => {
    assert.throws(() =>
      parseBudgets({ local: { "load-100000": { dashboard_admin: { p95: -1 } } } }),
      /non-negative p95/,
    );
    assert.throws(() => parseBudgets("not an object"), /object of machine classes/);
    assert.throws(() => parseBudgets({ local: { "load-100000": { dashboard_admin: {} } } }));
  });

  it("refuses a class that maps no sizes and a size that maps no scenarios", () => {
    assert.throws(() => parseBudgets({ local: null }), /must map profile sizes/);
    assert.throws(() => parseBudgets({ local: "nope" }), /must map profile sizes/);
    assert.throws(() => parseBudgets({ local: { "load-100000": null } }), /must map scenarios/);
    assert.throws(() => parseBudgets({ local: { "load-100000": "nope" } }), /must map scenarios/);
  });

  it("keeps the file it ships valid", () => {
    const budgets = parseBudgets(BUDGETS);
    assert.deepEqual(Object.keys(budgets).sort(), ["github-actions", "local"]);
  });
});
