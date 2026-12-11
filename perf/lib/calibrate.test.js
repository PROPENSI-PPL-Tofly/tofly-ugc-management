import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeBudgets, mergeBudget } from "./calibrate.js";

describe("turning baseline runs into a latency budget", () => {
  it("takes 1.5x the worst p95 per endpoint and rounds up", () => {
    const budget = computeBudgets([{ admin_dashboard: 28.9 }, { admin_dashboard: 24.2 }]);

    // worst = 28.9; 28.9 * 1.5 = 43.35, ceiled to 44.
    assert.deepEqual(budget, { admin_dashboard: { p95: 44 } });
  });

  it("merges every endpoint across runs, taking each one's worst", () => {
    const budget = computeBudgets([
      { admin_dashboard: 28.9, bulk_export: 2100 },
      { admin_dashboard: 24.2 },
    ]);

    assert.deepEqual(budget, {
      admin_dashboard: { p95: 44 },
      bulk_export: { p95: 3150 },
    });
  });

  it("reads one run as its own budget, and refuses to invent for no runs", () => {
    assert.deepEqual(computeBudgets([{ a: 10 }]), { a: { p95: 15 } });
    assert.throws(() => computeBudgets([]), /at least one/);
    assert.throws(() => computeBudgets("nope"), /at least one/);
  });
});

describe("merging a budget into the file", () => {
  it("adds the budget under its machine class and profile size without touching the rest", () => {
    const budgets = { local: { "load-100000": { x: { p95: 1 } } }, "github-actions": {} };

    const merged = mergeBudget(budgets, "local", "load", 50000, { y: { p95: 2 } });

    assert.deepEqual(merged.local["load-50000"], { y: { p95: 2 } });
    assert.deepEqual(merged.local["load-100000"], { x: { p95: 1 } });
    assert.deepEqual(merged["github-actions"], {});
  });

  it("creates a machine class that did not exist yet", () => {
    const merged = mergeBudget({}, "github-actions", "load", 100000, { a: { p95: 3 } });

    assert.deepEqual(merged["github-actions"]["load-100000"], { a: { p95: 3 } });
  });
});
