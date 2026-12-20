// Shared k6 runtime plumbing: the backend root, the run's session cookie, and how a profile's
// pure config becomes k6 `options`. k6-only globals (`__ENV`) are read here so the scenario files
// stay declarative.

import { scenarioConfig } from "../lib/scenario-config.js";

export const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:3001").replace(/\/+$/, "");
export const ADMIN_COOKIE = `__session=${__ENV.K6_ADMIN_COOKIE || ""}`;

/**
 * k6 options for one profile: its scenario (from the pure config) plus the thresholds that are
 * always held (a run that answers wrong or with HTTP errors is a failed run whatever the
 * latency) and any enforced latency budget layered on top.
 */
export function makeOptions(profile, latencyThresholds = {}) {
  const config = scenarioConfig(profile);
  const { executor, duration, vus, rate, timeUnit, maxVUs, preAllocatedVUs, stages } = config;

  let executorBody;
  if (executor === "constant-vus") {
    executorBody = { executor, vus, duration };
  } else if (executor === "constant-arrival-rate") {
    executorBody = { executor, rate, timeUnit, duration, maxVUs, preAllocatedVUs };
  } else {
    executorBody = { executor, stages, maxVUs };
  }

  return {
    scenarios: { [profile]: executorBody },
    thresholds: {
      checks: ["rate>0.99"],
      http_req_failed: ["rate<0.01"],
      ...latencyThresholds,
    },
  };
}
