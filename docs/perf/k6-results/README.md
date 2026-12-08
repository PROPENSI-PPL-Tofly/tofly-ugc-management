# k6 Results

Run output lives here. Nothing in this folder is hand-written: every `*.report.md` and
`baseline-*.json` is produced by a run.

## The report format

`perf/lib/summary.js` renders one markdown report per run:

```
# k6 report: <label>
- Finished: <iso>, run time <n> s
- k6 <version>, commit <sha>, env <local|staging|github-actions>
- Dataset: <rows> rows
- Thresholds failed: none            <- or: 2 (endpoint_p95, ...)

| Endpoint scenario | Requests | Req/s | Avg ms | Median ms | P95 ms | P99 ms | Max ms | HTTP failed | Checks passed |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| admin_dashboard  | ... |
```

The header is the traceability: every number below it belongs to a specific commit, environment
and dataset. "Checks passed" is the share of responses that were 200 **and** carried a complete
body — a fast wrong answer fails a run.

## Calibration protocol

1. Run the profile **three times**, report-only (`ENFORCE_PERF=false`), on the machine class you
   will enforce on.
2. Save each run's per-endpoint p95 as `baseline-<n>.json` (`{ "admin_dashboard": 28.9, ... }`).
3. `node data/calibrate.mjs <machineClass> <profile> <rows>` writes `1.5× the worst p95` into
   `perf/budgets/latency-budgets.json` under `${profile}-${rows}`.
4. From then on that class can enforce (`ENFORCE_PERF=true`). A class with no budget reports
   only — it never fails a run on a number nobody measured.

## Naming

`<profile>-<rows>-run<n>.report.md` for full runs, `baseline-<n>.json` for calibration inputs.
The before/after experiment pairs `load-100000-run1.report.md` (before) with the run taken after
the change, referenced from `docs/perf/k6-load-testing.md`.
