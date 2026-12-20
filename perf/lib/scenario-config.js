// Pure k6 scenario configuration. No `k6/...` import: the shape of each profile — which arrival
// model, how long, how many VUs — is unit-tested with plain Node before the scenario file is
// written. The scenarios/ files read these and hand them to k6's `options`.

import { PROFILE_TOTAL_VUS } from "./profiles.js";

const SM = PROFILE_TOTAL_VUS.smoke;
const LD = PROFILE_TOTAL_VUS.load;
const ST = PROFILE_TOTAL_VUS.stress;
const SP = PROFILE_TOTAL_VUS.spike;
const SK = PROFILE_TOTAL_VUS.soak;

/**
 * One profile's k6 options. `load` and `soak` use the open model (constant-arrival-rate) so a
 * slow server cannot slow the arrival rate and hide its own latency — the coordinated-omission
 * trap of the closed model. `stress` and `spike` use ramping-arrival-rate to find where it
 * breaks and how it recovers.
 */
export function scenarioConfig(profile) {
  switch (profile) {
    case "smoke":
      return {
        executor: "constant-vus",
        vus: SM,
        duration: "60s",
        durationSeconds: 60,
      };
    case "load":
      return {
        executor: "constant-arrival-rate",
        rate: 20,
        timeUnit: "1s",
        duration: "10m",
        durationSeconds: 600,
        maxVUs: LD,
        preAllocatedVUs: 20,
      };
    case "stress":
      return {
        executor: "ramping-arrival-rate",
        stages: [
          { duration: "2m", target: 10 },
          { duration: "3m", target: 40 },
          { duration: "3m", target: 80 },
          { duration: "2m", target: 0 },
        ],
        maxVUs: ST,
        durationSeconds: 600,
      };
    case "spike":
      return {
        executor: "ramping-arrival-rate",
        stages: [
          { duration: "10s", target: 5 },
          { duration: "30s", target: SP },
          { duration: "2m", target: SP },
          { duration: "30s", target: 0 },
        ],
        maxVUs: SP,
        durationSeconds: 190,
      };
    case "soak":
      return {
        executor: "constant-arrival-rate",
        rate: 10,
        timeUnit: "1s",
        duration: "1h",
        durationSeconds: 3600,
        maxVUs: SK,
        preAllocatedVUs: 10,
      };
    default:
      throw new Error(`unknown profile: ${profile}`);
  }
}

/**
 * The p95 threshold for one endpoint, wired only when the run enforces a budget. Report-only
 * runs must not carry a threshold they were told not to hold anyone to.
 */
export function thresholdsFor({ enforce, budget, endpoint }) {
  if (!enforce || typeof budget !== "number") return {};
  return { [`http_req_duration{endpoint:${endpoint}}`]: [`p(95)<${budget}`] };
}
