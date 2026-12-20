import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONTENT_STATUSES, inWindow, seedPlan } from "./seed-plan.js";

describe("the perf dataset plan", () => {
  const plan = seedPlan({ creators: 4, invoicesPerCreator: 12, contentsPerCreator: 6 });

  it("spreads invoices across the twelve months so every range reads real data", () => {
    const offsets = new Set(plan.invoices.map((invoice) => invoice.monthOffset));

    // The 3-month window (offsets 0-2), the 6-month-only band (3-5) and the 12-month-only band
    // (6-11) must each be populated, or a range reads an empty chart and the run measures
    // nothing.
    assert.ok([...offsets].some((offset) => inWindow(offset, 3)));
    assert.ok([...offsets].some((offset) => !inWindow(offset, 3) && inWindow(offset, 6)));
    assert.ok([...offsets].some((offset) => !inWindow(offset, 6) && inWindow(offset, 12)));
  });

  it("covers every content status the Ketepatan chart counts", () => {
    const statuses = new Set(plan.contents.map((content) => content.status));

    for (const status of CONTENT_STATUSES) {
      assert.ok(statuses.has(status), `missing content status ${status}`);
    }
  });

  it("reads a month offset against a range's window", () => {
    assert.equal(inWindow(0, 3), true);
    assert.equal(inWindow(2, 3), true);
    assert.equal(inWindow(3, 3), false);
    assert.equal(inWindow(5, 6), true);
    assert.equal(inWindow(11, 12), true);
    assert.equal(inWindow(12, 12), false);
  });

  it("is deterministic: the same inputs give the same plan", () => {
    assert.deepEqual(
      seedPlan({ creators: 4, invoicesPerCreator: 12, contentsPerCreator: 6 }),
      plan,
    );
  });
});
