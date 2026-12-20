// Pure report rendering for k6 runs. No `k6/...` import: the shape of a report — what a reader
// must see to judge a run — is unit-tested with plain Node. The k6 `handleSummary` adapter
// flattens k6's metrics into these rows and hands them here.

function pct(value) {
  return `${(value * 100).toFixed(2)}%`;
}

/**
 * The names of the thresholds that did not hold, from k6's threshold result map. An empty
 * answer is a green run; a non-empty one names exactly what regressed.
 */
export function thresholdsFailed(thresholds) {
  return Object.entries(thresholds ?? {})
    .filter(([, result]) => !result?.ok)
    .map(([name]) => name);
}

/**
 * The markdown report for one run: its provenance first (so a number can always be traced to a
 * commit, an environment and a dataset), then one row per endpoint, then the threshold verdict.
 */
export function renderReport(meta, rows, failedThresholds) {
  const verdict =
    failedThresholds.length === 0
      ? "Thresholds failed: none"
      : `Thresholds failed: ${failedThresholds.length} (${failedThresholds.join(", ")})`;

  const lines = [
    `# k6 report: ${meta.label}`,
    "",
    `- Finished: ${meta.finished}, run time ${meta.runtimeSeconds} s`,
    `- k6 ${meta.k6Version}, commit ${meta.gitSha}, env ${meta.env}`,
    `- Dataset: ${meta.dataset}`,
    `- ${verdict}`,
    "",
    "| Endpoint scenario | Requests | Req/s | Avg ms | Median ms | P95 ms | P99 ms | Max ms | HTTP failed | Checks passed |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];

  for (const row of rows) {
    lines.push(
      `| ${row.endpoint} | ${row.requests} | ${row.rps} | ${row.avg} | ${row.med} | ${row.p95} | ${row.p99} | ${row.max} | ${pct(row.httpFailed)} | ${pct(row.checksPassed)} |`,
    );
  }

  return lines.join("\n");
}
