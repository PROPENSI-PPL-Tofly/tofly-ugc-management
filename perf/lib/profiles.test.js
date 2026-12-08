import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FLOW_MIX,
  PROFILE_TOTAL_VUS,
  deepPage,
  mixSum,
  totalPages,
  vuShares,
} from "./profiles.js";

describe("the load profile's virtual users", () => {
  it("shares exactly one profile's worth of traffic between the flows", () => {
    // A distribution's shares sum to 1, but 0.3 + 0.15 + 0.2 + 0.2 + 0.1 + 0.05 in binary
    // floating point is 0.9999999999999999 — the invariant is "one within float error", not
    // bitwise equality.
    assert.ok(Math.abs(mixSum() - 1) < 1e-9);
  });

  it("derives each flow's peak VUs from the profile total so a scenario never exceeds its budget", () => {
    const shares = vuShares(30);

    assert.deepEqual(Object.keys(shares).sort(), Object.keys(FLOW_MIX).sort());
    for (const count of Object.values(shares)) {
      assert.ok(Number.isInteger(count));
      assert.ok(count >= 1);
    }
    // The shares are a partition: they add up to the profile's total exactly, never to a
    // rounded-over count that would quietly raise the whole test's VU ceiling.
    assert.equal(
      Object.values(shares).reduce((sum, count) => sum + count, 0),
      30,
    );
    assert.equal(shares.dashboard_admin, 8); // 1 floor + 7 of the 24 remaining
    assert.equal(shares.bulk_export, 2); // 1 floor + 1 of the 24 remaining
    assert.equal(shares.dashboard_creator, 5); // 1 floor + 4, its remainder winning a tie-break
  });

  it("keeps a small profile at one VU per flow, and refuses a total too small for that", () => {
    const shares = vuShares(6);

    assert.equal(
      Object.values(shares).reduce((sum, count) => sum + count, 0),
      6,
    );
    for (const count of Object.values(shares)) {
      assert.equal(count, 1);
    }
    assert.throws(() => vuShares(4));
  });

  it("names a total for every profile it knows and refuses a mix it cannot partition", () => {
    for (const name of ["smoke", "load", "stress", "spike", "soak"]) {
      assert.ok(PROFILE_TOTAL_VUS[name] >= 6);
    }
    assert.throws(() => vuShares(30, { unknown: 1, also_unknown: 2 }), /same flows/);
    assert.throws(() => vuShares(0, FLOW_MIX), /positive whole number/);
    // A mix that names the right flows but does not sum to one is still not a distribution.
    assert.throws(() => vuShares(30, { ...FLOW_MIX, bulk_export: 0.5 }), /sum to exactly 1/);
    assert.throws(() => vuShares(4), /at least one/);
  });
});

describe("the deep page a scenario reads", () => {
  it("counts the pages a seeded row total gives at the log's page size", () => {
    assert.equal(totalPages(100000, 20), 5000);
    assert.equal(totalPages(20, 20), 1);
    assert.equal(totalPages(0, 20), 0);
  });

  it("lands 90% of the way down the list, and never below the first page", () => {
    assert.equal(deepPage(5000), 4500);
    assert.equal(deepPage(10), 9);
    assert.equal(deepPage(1), 1);
    assert.equal(deepPage(0), 1);
  });
});
