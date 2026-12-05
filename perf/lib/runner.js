// Execute a plan over an injected fetch and record what came back. No `k6/...` import: this is
// the node-testable twin of flows/client.js, so the whole pure layer — plans, checks, reporting
// — can be proven to compose end-to-end (see test/pure-layer.e2e.test.js) before k6 ever runs.

import { dashboardProblems, exportFilename } from "./checks.js";

function evaluate(request, res, body) {
  const expectation = request.expect || {};

  if (expectation.status) {
    return {
      filename: null,
      problems: expectation.status.includes(res.status)
        ? []
        : [`status ${res.status} not in ${expectation.status.join("/")}`],
    };
  }

  const problems = [];
  if (res.status !== 200) problems.push(`status ${res.status}`);
  let filename = null;

  if (expectation.kind === "dashboard") {
    problems.push(...dashboardProblems(body));
  }
  if (expectation.kind === "export") {
    filename = exportFilename(res.headers);
    if (!filename) problems.push("export did not name a file");
  }

  return { filename, problems };
}

/**
 * Walk every request of every plan once, carrying the cookie, and record a result per request:
 * its tags, status, any parsed filename, and the problems that would fail a real run.
 */
export async function collectRun({ fetchImpl, plans, cookie }) {
  const results = [];

  for (const plan of plans) {
    for (const request of plan) {
      const init = { method: request.method, headers: { cookie } };
      if (request.body) init.body = request.body;

      const res = await fetchImpl(request.url, init);
      let body = null;
      try {
        body = JSON.parse(await res.text());
      } catch {
        body = null;
      }

      results.push({
        tags: request.tags,
        status: res.status,
        ...evaluate(request, res, body),
      });
    }
  }

  return results;
}
