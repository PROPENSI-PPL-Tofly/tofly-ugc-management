import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderReport, thresholdsFailed } from "./summary.js";

const META = {
  label: "load-100000",
  finished: "2026-12-05T10:00:00.000Z",
  runtimeSeconds: 600,
  k6Version: "2.4.0",
  gitSha: "94a12376",
  env: "local",
  dataset: "100000 rows",
};

const ROWS = [
  {
    endpoint: "dashboard_admin",
    requests: 3307,
    rps: 10.96,
    avg: 19.4,
    med: 17.9,
    p95: 28.9,
    p99: 36.3,
    max: 94.8,
    httpFailed: 0,
    checksPassed: 1,
  },
  {
    endpoint: "bulk_export",
    requests: 120,
    rps: 0.4,
    avg: 1200,
    med: 1150,
    p95: 2100,
    p99: 3800,
    max: 5200,
    httpFailed: 0,
    checksPassed: 1,
  },
];

describe("the run report", () => {
  it("names the run and its provenance", () => {
    const report = renderReport(META, ROWS, []);

    assert.ok(report.includes("load-100000"));
    assert.ok(report.includes("k6 2.4.0"));
    assert.ok(report.includes("94a12376"));
    assert.ok(report.includes("100000 rows"));
    assert.ok(report.includes("600 s"));
  });

  it("gives one row per endpoint with its latency percentiles", () => {
    const report = renderReport(META, ROWS, []);

    assert.ok(report.includes("dashboard_admin"));
    assert.ok(report.includes("bulk_export"));
    assert.ok(report.includes("| 28.9 |")); // dashboard_admin p95
    assert.ok(report.includes("| 2100 |")); // bulk_export p95
  });

  it("says plainly when no threshold failed, and which did when one did", () => {
    assert.ok(renderReport(META, ROWS, []).includes("Thresholds failed: none"));
    assert.ok(
      renderReport(META, ROWS, ["bulk_export_p95"]).includes("Thresholds failed: 1 (bulk_export_p95)"),
    );
  });

  it("renders an empty run without inventing rows", () => {
    const report = renderReport(META, [], []);

    assert.ok(report.includes("Thresholds failed: none"));
    assert.ok(!report.includes("dashboard_admin"));
  });

  it("reads k6's threshold results into one boolean", () => {
    assert.deepEqual(thresholdsFailed({ a: { ok: true }, b: { ok: true } }), []);
    assert.deepEqual(thresholdsFailed({ a: { ok: true }, b: { ok: false } }), ["b"]);
  });

  it("treats no threshold map as no failures and a missing result as a failure", () => {
    assert.deepEqual(thresholdsFailed(null), []);
    assert.deepEqual(thresholdsFailed(undefined), []);
    assert.deepEqual(thresholdsFailed({ a: {} }), ["a"]);
    assert.deepEqual(thresholdsFailed({ a: null }), ["a"]);
  });
});
