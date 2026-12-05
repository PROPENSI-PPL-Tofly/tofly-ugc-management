# k6 Load Testing — Methodology and Results

Performance testing for the Tofly executive dashboards, bulk invoice export and calendar burst,
built as a complement to the audit-log suite on `qa/audit-logs-k6-load-testing`. This document is
the written half of the CPL 6 evidence: what was tested, how, why the method follows current
practice, and what the numbers say about the benefit to the project.

## 1. What is under test

| Surface | Endpoint | Why it matters |
|---|---|---|
| Executive dashboard | `GET /admin/dashboard?range=3\|6\|12` | Six KPIs + three charts + creator rows computed per request |
| Creator dashboard | `GET /me/dashboard` | Sent-vs-quota + running-invoice estimate |
| Bulk invoice export | `POST /invoices/bulk-export` | CPU-heavy ZIP + XLSX build, the likeliest bottleneck |
| Calendar month open | `GET /contents` × N | The ~19 parallel page fetches the frontend fires |
| Admin lists | `GET /invoices`, `GET /contents` | The two tables behind the most real traffic |

## 2. Method

- **Open model for load and soak** (`constant-arrival-rate`). A closed `ramping-vus` model lets a
  slowing server slow the traffic down and hide its own latency — the coordinated-omission trap.
  k6's arrival-rate executors hold the request rate fixed so degradation shows up as latency.
- **Stress** (`ramping-arrival-rate`) finds the breaking point; **spike** measures recovery from a
  deadline-day burst; **soak** (1 h) watches for connection-pool or memory drift.
- **Correctness under load, not just speed.** Every response is checked against a contract
  (`perf/lib/checks.js`): a run that answers 200 with a half-read body fails.
- **Security-adjacent probes** (`scenarios/resilience.js`): an unauthenticated read must fail
  closed (401/403), and an oversized export must still answer 422 under concurrency — limits that
  are not bypassable by racing.
- **BDD** (`scenarios/bdd.js`, k6chaijs): the dashboard contract as Given/When/Then, the same
  vocabulary a Cucumber/Behave suite would use.
- **Regression budgets, not SLOs.** `perf/budgets/latency-budgets.json` holds per-endpoint p95
  budgets = 1.5× the worst of three report-only baseline runs — tripwires with headroom, enforced
  only once a machine class is calibrated (`ENFORCE_PERF=true`). An uncalibrated runner reports,
  it does not fail.

## 3. How to run

```bash
cd perf
npm test                     # pure layer + end-to-end stub proof (no target needed)
node data/create-sessions.mjs   # mint session cookies (needs BASE_URL + ADMIN_COOKIE)
npm run perf:smoke           # then load / stress / spike / soak / resilience / bdd
node data/calibrate.mjs local load 100000   # turn three baselines into enforced budgets
```

Each run writes `perf/results/summary.json` and a markdown report through `perf/lib/summary.js`:
provenance (k6 version, commit, env, dataset), one row per endpoint (requests, req/s, avg, med,
p95, p99, max, HTTP failed, checks passed), and the threshold verdict.

## 4. The before/after experiment (the benefit)

The suite's headline experiment runs the same load before and after a real optimisation, to turn
a microbenchmark win into user-visible numbers.

**The optimisation:** the `jakartaDay` hot path. Profiling (`docs/perf/profiling-notes.md`,
commit `6da0b0bd`) attributed **89.6% of the workload's CPU** (11,243.9 ms of a 12.5 s run) to
`jakartaDay` constructing an `Intl.DateTimeFormat` per row; hoisting one formatter to module scope
took the same workload to **0.54 s** and the micro-benchmark from **574 to 27,977 ops/s (~48×)**.

**What k6 adds:** microbenchmarks measure a function; k6 measures the *request*. The table below
is filled from the runs recorded in `perf/results/` — p95, throughput and error rate at the same
arrival rate, before and after `6da0b0bd`.

| Metric (load profile, 20 req/s) | Before `6da0b0bd` | After | Change |
|---|---|---|---|
| `admin_dashboard` p95 | _to record_ | _to record_ | — |
| `content_list` p95 | _to record_ | _to record_ | — |
| throughput (req/s held) | _to record_ | _to record_ | — |
| HTTP failures | _to record_ | _to record_ | — |

**Secondary experiment:** the calendar burst. Reviewing PR #213, the ~19 parallel page fetches
per month open were flagged as a batching candidate. `scenarios/spike.js` measures the burst as-is
and with batching, to confirm or reject the review's recommendation with numbers.

**Monitoring correlation:** each run records `pg_stat_statements` output and Cloud Run CPU
throttling / instance count beside the k6 summary, so a latency change is attributed to a query or
a scale event rather than guessed at. This is the "monitoring data" the rubric asks a benefit
claim to rest on.

## 5. Risks and how they are handled

- **Cold starts** skew first-request p95 — a warm-up iteration runs first, warm and cold are
  reported separately.
- **Cookie expiry during soak** — cookies are minted per run; a 401 cluster is treated as an
  artifact, not an app bug (`perf/lib/auth.js` refuses to start on a dead cookie).
- **Cost and noise on shared infra** — capped VUs, an off-peak schedule, and no load run on every
  push.

## 6. What a run proves (reading the output)

A green run means: every endpoint answered 200 **and** carried a complete body, the auth boundary
and request limits held, no threshold that was enforced regressed, and the latency numbers are
traceable to a commit, an environment and a dataset through the report header. A red run names the
endpoint and the threshold that failed.
