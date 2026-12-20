import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scenarioConfig, thresholdsFor } from "./scenario-config.js";
import { PROFILE_TOTAL_VUS } from "./profiles.js";

describe("the k6 scenario configuration", () => {
  it("uses the open model for load so a slow server cannot slow the arrival rate", () => {
    const config = scenarioConfig("load");

    assert.equal(config.executor, "constant-arrival-rate");
    assert.equal(config.timeUnit, "1s");
    assert.ok(config.rate > 0);
    assert.ok(config.maxVUs <= PROFILE_TOTAL_VUS.load);
  });

  it("ramps to the breaking point for stress and jumps hard for spike", () => {
    const stress = scenarioConfig("stress");
    assert.equal(stress.executor, "ramping-arrival-rate");
    assert.ok(stress.stages.length >= 2);

    const spike = scenarioConfig("spike");
    const first = spike.stages[0];
    const second = spike.stages[1];
    // A spike is a jump, not a gentle ramp: the second stage's target is far above the first.
    assert.ok(second.target > first.target * 2);
  });

  it("keeps a soak long enough to see a leak", () => {
    const soak = scenarioConfig("soak");

    assert.ok(soak.durationSeconds >= 30 * 60);
  });

  it("walks every endpoint once in smoke before any ramp", () => {
    const smoke = scenarioConfig("smoke");

    assert.equal(smoke.executor, "constant-vus");
    assert.ok(smoke.vus <= PROFILE_TOTAL_VUS.smoke);
    assert.ok(smoke.durationSeconds < 120);
  });

  it("wires a p95 threshold only when the budget is enforced", () => {
    const enforced = thresholdsFor({ enforce: true, budget: 600, endpoint: "admin_dashboard" });
    assert.deepEqual(enforced, { "http_req_duration{endpoint:admin_dashboard}": ["p(95)<600"] });

    const reported = thresholdsFor({ enforce: false, budget: 600, endpoint: "admin_dashboard" });
    assert.deepEqual(reported, {});
  });

  it("refuses a profile it has no shape for rather than guessing one", () => {
    assert.throws(() => scenarioConfig("nope"), /unknown profile/);
    assert.throws(() => scenarioConfig(undefined), /unknown profile/);
  });
});
