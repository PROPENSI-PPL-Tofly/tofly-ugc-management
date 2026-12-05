// The one k6 adapter in the suite. Everything else is pure and unit-tested; this file is the
// thin edge that turns a request descriptor from lib/flow-plans.js into a real k6 request and a
// set of checks. k6-only imports live here and in scenarios/, never in lib/ or data/.
//
// Not unit-tested by Node (it imports `k6/`): its rules — which status is acceptable, whether a
// body is complete, whether an export names its file — are all in lib/checks.js and tested there.

import http from "k6/http";
import { check } from "k6";
import { dashboardProblems, exportFilename } from "../lib/checks.js";

/** Send one planned request, carrying the run's session cookie unless the probe is unauthenticated. */
export function send(request, sessionCookie) {
  const params = { tags: request.tags, headers: {} };
  if (sessionCookie && request.auth !== false) {
    params.headers.cookie = sessionCookie;
  }
  return request.method === "POST"
    ? http.post(request.url, request.body, params)
    : http.get(request.url, params);
}

/**
 * Check one response. A resilience probe checks only the status it expects; a normal endpoint
 * must be 200 *and* carry a complete body, so a fast-but-wrong answer fails the run.
 */
export function assertResponse(request, res) {
  const expectation = request.expect || {};

  if (expectation.status) {
    check(res, {
      [`status is ${expectation.status.join(" or ")}`]: (r) => expectation.status.includes(r.status),
    });
    return;
  }

  check(res, { "status is 200": (r) => r.status === 200 });

  if (expectation.kind === "dashboard") {
    const problems = dashboardProblems(res.json() ?? null);
    check(res, { "dashboard body is complete": () => problems.length === 0 });
  }

  if (expectation.kind === "export") {
    const name = exportFilename(res.headers);
    check(res, { "export names its file": () => typeof name === "string" && name !== "" });
  }
}

/** Walk a whole plan once: send each request and check its answer. */
export function runPlan(plan, sessionCookie) {
  for (const request of plan) {
    assertResponse(request, send(request, sessionCookie));
  }
}
