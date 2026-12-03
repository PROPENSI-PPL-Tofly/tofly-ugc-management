# Log Aktivitas under load: Grafana k6 load & performance testing

Branch: `qa/audit-logs-k6-load-testing` (from `origin/staging` @ `567e2342`) · Target: PBI-23
"Log Aktivitas" API (SCRUM-296, merged in PR #236) · Tool: Grafana k6 **v2.4.0** (pinned)

Everything here ran against **synthetic data in a disposable PostgreSQL 17 database** that was
thrown away after each run. No deployed environment, production data or shared database was used,
and no number below was estimated: each comes from a k6 report or a query plan produced on this
branch (raw reports are kept out of git under `backend/performance/results/`, see §13).

## 1. What Grafana k6 is, and what load testing means

[Grafana k6](https://grafana.com/docs/k6/latest/) is an open-source load-testing tool. A test is a
JavaScript file; k6 runs it in many **virtual users (VUs)** at once, each one a loop that sends
real HTTP requests, and records for every request its timings and outcome. **Checks** assert
things about each response (status, body), **thresholds** turn metric limits into a pass/fail exit
code, and **scenarios/executors** decide how many VUs run when.

**Load testing** measures how a running system behaves while many clients use it at the same
time: how long requests take as concurrency rises (average, P95, P99), how many it serves per
second (throughput), whether any fail, and — the part a status code cannot show — whether the
answers are still *correct* under that pressure. It is dynamic, behavioural analysis of the
deployed artefact (the built backend, its database and its auth path), not of the source text.

## 2. Why k6, and why "Log Aktivitas"

**Why k6.** It is a single pinned binary (no npm dependency added to the backend), its scripts are
JavaScript like the rest of the repo and can parse and assert on JSON, its `ramping-vus` executor
gives an exact, documented concurrency profile, thresholds give CI a clean exit code (k6 exits 99
when one is crossed), and `handleSummary()` writes machine- and human-readable reports for
artifacts. JMeter/Gatling were not chosen: both need a JVM and their test plans are further from
the team's TypeScript/JavaScript stack.

**Why Log Aktivitas.** It is the one Super Admin read path that grows without bound: `audit_logs`
is **append-only** (a trigger refuses UPDATE/DELETE/TRUNCATE), so every action in the app adds a
row forever. Each `GET /audit-logs` runs a filtered `count`, an `OFFSET` page query and a creator
lookup; `GET /audit-logs/filter-options` runs two `GROUP BY`s over the whole table plus a creator
lookup. Unit and e2e tests prove these are *correct* on a handful of rows; nothing proved how they
behave on hundreds of thousands of rows with several Super Admins reading at once.

## 3. What already guards quality, and what k6 adds

Inspected on `origin/staging` @ `567e2342`:

| Tool | Kind of analysis | Where it runs |
|---|---|---|
| SonarCloud (`backend.yml`/`frontend.yml`, `sonar.qualitygate.wait=true`) | static: bugs, smells, security hotspots, duplication, coverage gate | CI on PRs and `main` |
| Oxlint (backend `npm run lint`), ESLint (frontend) | static: lint rules | CI |
| Vitest unit + e2e (`npm run test:cov`, `npm run test:e2e`) | dynamic, functional, single request at a time | CI |
| Vitest coverage thresholds (backend lines ≥ 80%, `src/auth/**` 100%) + badges | test adequacy | CI |
| OWASP ZAP baseline (`zap.yml`) | dynamic, passive web-security scan | CI on every push |
| Stryker mutation testing (`stryker.config.mjs`, `npm run test:mutation`) | test-strength | **manual only** (no workflow runs it; `break: null`) |
| Micro-benchmarks + CPU profiling (`backend/scripts/bench/`, `docs/perf/profiling-notes.md`) | performance of in-process hot functions | manual |
| `EXPLAIN` query-plan analysis (`explain-hot-queries.sql`) | database plans for the invoice roster | manual |
| Sentry (`instrument.ts`), deploy smoke test (`/health`) | production error/trace monitoring; liveness | deployed environments |

**The gap k6 fills.** None of the above sends *concurrent* HTTP traffic through the real stack and
asks whether it stays fast **and correct**. Sonar/lint read code without running it. Vitest runs one
request at a time on tiny data. ZAP looks for security headers and leaks, not latency. The existing
benches time single functions in-process, and the existing `EXPLAIN` work covers a different
workload (the invoice roster) without HTTP, auth or concurrency. k6 is therefore a new method, not
a repeat: **HTTP API load testing under concurrent use, with behavioural assertions**, plus
database profiling (`pg_stat_statements`, `EXPLAIN ANALYZE`) aimed by what the load test found.

How the methods relate across the QA lifecycle: static analysis (Sonar, lint) catches defects in
code before it runs; functional tests (Vitest) prove behaviour on fixed inputs; coverage and
mutation testing measure how well those tests constrain the code; ZAP checks the running app's
security surface; micro-benchmarks and profiling explain *where* CPU goes; **k6 measures the
system as users experience it — under load, end to end — and turns "is it still fast and
correct?" into a repeatable, gated check.**

## 4. Test architecture

```
 ┌──────────────── disposable PostgreSQL 17 (database `tofly_perf`) ────────────────┐
 │ migrations (prisma migrate deploy) + ops/hand-off-ownership.sql                    │
 │ seed-audit-logs.sql: N audit_logs rows, 2 000 creators, ANALYZE                    │
 │ create-load-test-sessions.mjs: synthetic Super Admin + Admin, 31 app_sessions rows │
 └───────────────────────────────▲──────────────────────────────────────────────────┘
                                 │ Prisma (role tofly_app, pool 5)
 ┌───────────────────────────────┴───────┐        ┌───────────────────────────────┐
 │ built backend `node dist/main.js`     │ ◄──────│ k6 v2.4.0  audit-logs.k6.js   │
 │ DEV_AUTH_ENABLED=false                │  HTTP  │ 4 scenarios, ≤ 30 VUs total   │
 │ AdminGuard → session → whitelist →    │        │ checks + thresholds           │
 │ SuperAdminGuard → AuditLogsService    │        │ handleSummary → .md + .json   │
 └───────────────────────────────────────┘        └───────────────────────────────┘
```

| File | Role |
|---|---|
| `backend/performance/seed-audit-logs.sql` | deterministic synthetic dataset, with safety guards |
| `backend/performance/create-load-test-sessions.mjs` | real Super Admin sessions through the app's own DI |
| `backend/performance/audit-logs.k6.js` | scenarios, behavioural checks, thresholds, reports |
| `backend/performance/latency-budgets.json` | calibrated P95 regression budgets per machine class |
| `backend/performance/run-local.sh` | the whole pipeline on a developer machine (Docker) |
| `.github/workflows/audit-logs-performance.yml` | the same pipeline in CI |

## 5. Authentication: the real Super Admin path, never a shortcut

`/audit-logs` sits behind `SuperAdminGuard` (extends `AdminGuard`). `DEV_AUTH_ENABLED=true` would
let a request **without** a session cookie straight through, skipping the session lookup and the
whitelist — a cheaper path than production's, so it is never used here:

* `create-load-test-sessions.mjs` refuses to run if `DEV_AUTH_ENABLED=true` or
  `NODE_ENV=production`; `run-local.sh` and the workflow both start the backend with
  `DEV_AUTH_ENABLED=false` explicitly (explicit env wins over any `backend/.env`).
* The helper boots the compiled **`SessionModule`** with `NestFactory.createApplicationContext`,
  upserts `perf-super-admin@perf.tofly.invalid` (`is_admin=true`, `admin_role='super_admin'`,
  active) and `perf-admin@perf.tofly.invalid` (`admin_role='admin'`), and asks the app's own
  `ACCESS_CHECK.resolveUser()` to confirm the whitelist reads them as `super_admin` / `admin`.
* It then calls **`AppSessionService.start()`** — the method sign-in uses, and the one
  `backend/test/sessions.ts` uses for e2e — once per VU (30) plus once for the Admin. Each call
  stores a new hashed `app_sessions` row; only the cookie ids are written to a mode-600 JSON file
  that **must be outside the repository** (the helper refuses otherwise).
* k6's `setup()` proves the path before any load: no cookie → **401** (so dev auth is off), the
  plain Admin's real session → **403** (so SuperAdminGuard's live whitelist check runs), every
  Super Admin session → **200**. Any other answer aborts the run.
* VU *n* always sends session *n* (`exec.vu.idInTest`), so every VU has its own session row and
  every request performs the production work: session lookup by hash, idle-expiry `UPDATE`,
  whitelist `users` lookup, role check, then the audit-log queries.

Cookies are never committed, printed, returned from `setup()` (whose data can reach the summary)
or uploaded: in CI they live under `$RUNNER_TEMP/k6-secrets` and are deleted in an `always()` step.

## 6. Synthetic dataset

`seed-audit-logs.sql` (psql variables `rows`, `creators`) — deterministic: no `random()`, no
`now()`; ids are `md5('tofly-perf-…' || n)::uuid`; the same size gives byte-identical data.

* **Rows**: actions cycle through **20 of the 21** actions in `AUDIT_ACTIONS`
  (`backend/src/audit/audit-actions.ts`), each with its real category and target type.
  **`buffer_changed` is deliberately left out** so the cycle stays exactly 20 long: that makes
  every per-action and per-category total an exact multiple of `rows / 20`, which k6 asserts. Its
  category, `pengaturan`, is still covered by `rate_formula_changed`. So the load test does **not**
  exercise every action: no seeded row has `action = buffer_changed`, and no filter case asks for
  it. (The message of commit `89144c99` says "every action of audit-actions.ts"; that overstates
  it, and this section is the correct statement.) Timestamps spread evenly over 2025-01-01 → 2026-11-30 in **groups of four equal
  moments**, so the `id DESC` tie-break is exercised on every page.
* **Actors**: 40 Admins "Perf Admin 01–40" (01–03 Super Admin role), one of whom was renamed
  ("Perf Admin 01 Lama" in the older half) to exercise "named as they last acted"; creators
  0001–0010 acting on their own entries; 10% "Sistem" rows (`actor_user_id` null).
* **Creators**: 2 000 real `creators` (+ their `users`), taken in turn by creator/invoice entries;
  1 in 97 such entries points at a creator that **does not exist** (must show as no creator and be
  absent from the filter options).
* **Guards**: refuses unless the database is named `tofly_perf`, `audit_logs` is empty, and no user
  exists outside `@perf.tofly.invalid`; checks after seeding that all 2 000 creators and 50 actors
  are named (the facts k6 asserts); ends with `ANALYZE`. No `DELETE`/`TRUNCATE` is ever attempted —
  the database is discarded instead (locally, `run-local.sh` removes the container it created; in
  CI, the runner itself).
* Verified: on the `postgres` database the guard answers *"refusing to seed postgres: the load-test
  seed only runs on a database named tofly_perf"*; a second seed answers *"audit_logs already has
  rows (append-only, so use a fresh database)"*.

## 7. Scenarios and virtual users

| Scenario | Request | Share of VUs | Behavioural checks (every response) |
|---|---|---:|---|
| A `list_first_page` | `GET /audit-logs?page=1` | 30% | 200, `no-store`, shape, `pageSize` 20, ≤ 20 rows, `totalPages = ceil(total/20)`, full page, newest-first + id tie-break, rows well formed (category matches action, creator name matches seed), **total = seeded rows** |
| B `list_filtered` | `GET /audit-logs?page=1&…` cycling 10 cases: category; action; category+action; one actor; renamed actor; Sistem; one creator; two creators+category; a WIB date range; all five filters | 35% | all of the above, plus **every row matches its filters**, the case is non-empty, and exact totals where the seed fixes them (category, action, category+action, Sistem) |
| C `list_deep_page` | `GET /audit-logs?page=⌊0.9 × pages⌋` (OFFSET ≈ 90% of the log) | 15% | as A, and the page returned is the one asked for |
| D `filter_options` | `GET /audit-logs/filter-options` | 20% | 200, `no-store`, exactly the 50 seeded actors **by newest name**, "Sistem" last, exactly the 2 000 existing creators and none that is gone, both lists sorted |

**Concurrency is capped in total, not per scenario.** Each scenario is a `ramping-vus` executor
whose stage targets are a largest-remainder split of one total, so at every stage boundary the four
add up exactly to it (30 → 9 + 11 + 4 + 6).

| Profile | Stages (total VUs) | Duration | Used for |
|---|---|---|---|
| `full` | 0→3 (30 s), →10 (45 s), →20 (45 s), →30 (45 s), hold 30 (2 min), →0 (15 s) | ~5 min | baselines, weekly run |
| `pr` | 0→2 (15 s), →5 (30 s), hold 5 (30 s), →0 (10 s) | ~1.5 min | pull-request gate |

Think time 0.5 s between a VU's requests. **This is a deliberate stress profile, not observed
traffic.** No production concurrency or request-rate measurement was used to choose it. 30 VUs, each
pausing only 0.5 s, are meant to push well past normal interactive use so that scaling problems
show early. It does not claim that 30 Super Admins use the page at once.

## 8. Metrics

| Metric (per scenario) | k6 source | Meaning |
|---|---|---|
| Average, median | `latency_<scenario>` Trend | typical response time |
| **P95 / P99** | same | what the slowest 5% / 1% of requests experience |
| Max | same | worst single request (noisy; not gated) |
| Throughput (req/s) | `requests_<scenario>` Counter rate | requests completed per second |
| HTTP failed rate | `http_req_failed{endpoint:…}` | non-2xx/3xx or transport errors |
| Check pass rate | `checks{endpoint:…}` | share of behavioural assertions that held |

Per-case latency for scenario B (`latency_case_<name>`) shows which filter combination is slowest.

## 9. Baseline methodology

1. Seed a fresh disposable database, start the built backend once, then run the **same** `full`
   workload three times (fresh sessions each run) — report-only latency, behaviour gated.
2. Start at 100k rows. When 100k showed no bottleneck, repeat at **500k**, then **1M**.
3. Profile the largest size with `pg_stat_statements` (`PG_STAT=true`, separate run so baselines
   carry no profiler), then `EXPLAIN (ANALYZE, BUFFERS)` the statements that dominate.
4. Optimise only what the evidence names; otherwise record the measured ceiling.

Environment for every number below: Windows 11 laptop, backend `node dist/main.js` (Node 24.21.0)
natively, PostgreSQL 17 in Docker Desktop on the same machine, k6 v2.4.0 natively, Prisma pool
`connection_limit=5`, think time 0.5 s, `full` profile (peak 30 VUs: 9/11/4/6).

## 10. Results (all measured; 0 failed requests and 100% checks in every run)

Raw reports: [`docs/perf/k6-results/`](k6-results/). Latency in ms.

### 100k rows — 3 runs (commit `5a98656c`)

| Scenario | Req/s (r1/r2/r3) | Avg | P95 (r1 / r2 / r3) | P99 (r1 / r2 / r3) |
|---|---|---|---|---|
| A first page | 10.96 / 11.02 / 11.03 | 16.5–19.4 | 28.9 / 21.6 / 20.7 | 36.3 / 26.4 / 24.2 |
| B filtered | 13.59 / 13.66 / 13.67 | 11.3–13.9 | 24.2 / 18.6 / 18.4 | 30.8 / 22.9 / 22.8 |
| C deep page (4 500) | 4.48 / 4.50 / 4.50 | 30.3–32.9 | 42.4 / 35.9 / 35.6 | 48.3 / 39.7 / 40.3 |
| D filter options | 6.91 / 6.95 / 6.96 | 36.7–39.8 | 47.9 / 42.0 / 41.4 | 54.5 / 46.2 / 46.6 |

Run 1 is slightly slower (cold caches / JIT); runs 2–3 agree within 1 ms. **No bottleneck at 100k**:
throughput is bounded by the think time, not the server.

### 500k rows — 3 runs (commit `6502d2fb`)

| Scenario | Req/s (r1/r2/r3) | Median (r1/r2/r3) | P95 (r1 / r2 / r3) | P99 (r1 / r2 / r3) |
|---|---|---|---|---|
| A first page | 10.23 / 9.86 / 9.68 | 48.8 / 52.4 / 53.4 | 98.0 / 162.3 / 224.1 | 127.8 / 250.2 / 327.8 |
| B filtered | 13.16 / 12.68 / 12.50 | 19.4 / 23.3 / 24.6 | 79.5 / 136.3 / 187.9 | 114.3 / 233.1 / 301.7 |
| C deep page (22 500) | 3.59 / 3.51 / 3.39 | 164.8 / 172.7 / 170.7 | 193.8 / 238.7 / 374.2 | 218.7 / 375.8 / 474.3 |
| D filter options | 6.52 / 6.21 / 6.09 | 66.4 / 73.8 / 75.9 | 106.0 / 194.5 / 248.4 | 147.8 / 303.5 / 365.6 |

Medians are stable across runs while P95/P99 grew run over run on the same database and backend
process. That pattern points to tail noise on the shared laptop host (Docker Desktop VM, one
backend process kept up across runs) rather than to the data; it was **not** investigated further
(see §15). It is also exactly why latency gates need repeated calibration runs.

### 1M rows — 1 run with `pg_stat_statements` (commit `6502d2fb`)

| Scenario | Req/s | Avg | Median | P95 | P99 |
|---|---:|---:|---:|---:|---:|
| A first page | 6.96 | 308.0 | 216.8 | 864.5 | 1 146.8 |
| B filtered | 9.36 | 237.3 | 143.1 | 802.3 | 1 043.3 |
| C deep page (45 000) | 2.25 | 550.6 | 413.9 | 1 308.4 | 1 588.9 |
| D filter options | 4.41 | 334.5 | 256.9 | 914.3 | 1 182.4 |

Still 100% correct with 0 errors, but **saturated**: throughput fell ~35% versus 100k (think time
unchanged), so requests queue. One run only, with a profiler attached — treat it as a diagnostic,
not a baseline.

## 11. Bottleneck analysis (1M rows)

Database time during the 1M run, by statement (`k6-results/full-1000000-run1.pg_stat_statements.txt`):

| Statement (from Prisma) | Calls | Total s | Mean ms | Hypothesis |
|---|---:|---:|---:|---|
| unfiltered `count(*)` (A, C) | 2 814 | 263.7 | 93.7 | **confirmed**: the largest cost |
| page `findMany … ORDER BY occurred_at DESC, id DESC OFFSET … LIMIT 20` | 2 814 | 202.2 | 71.8 | **confirmed** for deep OFFSET |
| filter options: `GROUP BY actor_user_id, actor_name` | 1 378 | 159.1 | 115.4 | **confirmed** |
| filter options: `GROUP BY creator_id` | 1 378 | 153.9 | 111.7 | **confirmed** |
| creator-name lookup (`creators WHERE id IN (…)`) | 1 378 | 1.5 | 1.06 | **rejected**: negligible |
| filtered counts (narrow filters: actor, date range) | 286–572 | 1.6–3.9 | 3.4–13.9 | fine: indexes do their job |
| session lookup / idle update / whitelist | — | < top 12 | — | negligible |

`EXPLAIN (ANALYZE, BUFFERS)`, single user, 1M rows:

* unfiltered count → **Index Only Scan on `audit_logs_pkey`**, 1 000 000 rows, 115 ms;
* page 45 000 → **Index Only Scan on `audit_logs_occurred_id_idx`**, 900 000 entries skipped, 109 ms;
* both GROUP BYs → **Parallel Seq Scan** + partial hash aggregate, 64–69 ms, 51 actors / 2 005 creators.

**Conclusion: the existing indexes are adequate and used.** The costs are linear in table size by
design — an exact count must visit every entry, `OFFSET n` must walk past `n` entries, and the
filter options aggregate the whole log on every call. No additional index removes any of them.

## 12. Optimisation decision: none shipped (evidence-based)

Every fix that would reduce these costs changes observable behaviour, so none of them is a pure
optimisation this QA branch can make on its own:

| Option | Removes | Cost / behaviour change |
|---|---|---|
| short-TTL cache of `filter-options` (e.g. 30–60 s) | both GROUP BYs on most calls | a newly acting Admin/creator appears up to a minute late |
| keyset (cursor) pagination | deep OFFSET | API and frontend contract change (no "jump to page N") |
| estimated / capped total (`pg_class.reltuples`, or "10 000+") | the unfiltered count | "Total" no longer exact (AC on page count) |

Why nothing was shipped, using only what was measured:

1. **Each option needs a product decision.** Staleness, a pagination contract change or an
   inexact total all affect PBI-23's acceptance criteria, so the PO decides, not a QA branch.
2. **The measured curve shows where the cost starts, not whether production has reached it.** At
   100k rows every endpoint held **P95 < 50 ms** under the 30-VU stress profile. At 500k the P95 of
   every endpoint exceeded 79 ms in all three runs, and 100 ms in runs 2 and 3. At 1M rows it was
   0.8–1.3 s.
3. **Tofly's real audit-log volume and growth rate are unknown.** This work measured neither, and
   no estimate of them is used here. Whether optimisation is needed *now* therefore stays open. It
   cannot be settled from these runs alone.

**Recorded follow-up (not done here):** measure the production (or staging) size of `audit_logs`
and its growth per month with a read-only `select count(*)` / `pg_class.reltuples`, done by
whoever owns that database. Compare the result with the curve in §10. If the table is near or
past the ~500k level, or will be within the planning horizon, start with the filter-options
cache: it is the largest share of database time with the smallest behaviour change. Get the PO to
agree, then re-run this exact workload and compare.

## 13. Execution modes and thresholds

| | Mode A — report only (default) | Mode B — enforced (`ENFORCE_PERF=true`) |
|---|---|---|
| `checks{endpoint:*}` | `rate==1` (enforced) | `rate==1` |
| `http_req_failed{endpoint:*}` | `rate<0.01` (`full`), `rate==0` (`pr`) | same |
| `latency_*` P95 | not set | `p(95) < budget` from `latency-budgets.json[BUDGET_ENV]["profile-rows"]` |

Report-only is a **conditional threshold set**, not `abortOnFail: false` (which only controls
early stopping; a crossed threshold still fails the run). Asking to enforce without a calibrated
budget throws at start-up (verified: *"ENFORCE_PERF=true but latency-budgets.json has no
github-actions budget for pr-20000: calibrate one from repeated report-only runs first"*). Verified
with `k6 inspect`: mode A has the 8 behaviour/HTTP thresholds; mode B adds the 4 latency ones.

**Budget ≠ SLO.** An *acceptable response-time target* is a product promise (e.g. "the page loads
in under a second") and belongs to the PO. A *regression threshold* is a tripwire set relative to a
measured baseline so a change that makes the code meaningfully slower fails CI. The `local`
`full-100000` budgets are **1.5 × the highest P95 of the three 100k runs** (45 / 40 / 65 / 75 ms for
A / B / C / D). The `github-actions` budgets are empty on purpose: runner hardware differs from the
laptop and is noisy, and the 500k data above shows how much tails move between identical runs.

## 14. GitHub Actions (`.github/workflows/audit-logs-performance.yml`)

Independent of `backend.yml`, `frontend.yml` and `zap.yml` (none was edited).

| Trigger | Profile / rows | Gate |
|---|---|---|
| PR → `staging` touching audit-logs, audit, auth, prisma, performance, lockfile or the workflow | `pr` / 20k | behaviour + zero HTTP errors; latency reported |
| weekly schedule (Mon 03:00 WIB; runs once the file is on the default branch) | `full` / 100k | behaviour + HTTP; latency report-only |
| `workflow_dispatch` | choose `pr`/`full`, 20k–1M, enforce on/off | enforce needs `github-actions` budgets |

Steps: Postgres 17 service (database `tofly_perf`) → `npm ci` → `prisma generate` → the same
bootstrap-roles / `migrate deploy` / hand-off as Backend CI → seed → build → backend with
`DEV_AUTH_ENABLED=false` → sessions under `$RUNNER_TEMP/k6-secrets` → k6 v2.4.0 downloaded and
**sha256-verified** against the release checksums → run → report into the job summary →
artifact upload with `if: always()` (reports only; never sessions or logs) → delete sessions.
Validated with `actionlint` 1.7.7 (no findings for this file). **The branch is pushed to origin,
but this workflow has not run on GitHub yet.** A push alone does not trigger it: only a PR to
`staging`, the schedule on the default branch, or a manual dispatch does, and none has happened.

## 15. Reproduce locally

```bash
cd backend
npm ci && npx prisma generate && npm run build
# Docker required. K6_BIN optional (defaults to the grafana/k6:2.4.0 image).
ROWS=100000 PROFILE=full RUNS=3 bash performance/run-local.sh          # baseline
ROWS=1000000 RUNS=1 PG_STAT=true bash performance/run-local.sh         # + pg_stat_statements
ROWS=100000 ENFORCE_PERF=true bash performance/run-local.sh            # mode B (local budgets)
```

Reports land in `backend/performance/results/` (git-ignored). Each invocation creates its own
container with a unique name (`tofly-k6-db-<time>-<pid>`), or uses `DB_CONTAINER=<name>` and
refuses to start if that name is already taken. It records the id `docker create` returned and,
at exit, removes **only that id**. It never removes a container it did not create.
`KEEP_DB=true` keeps it for `EXPLAIN` and prints the name to remove it by.

## 16. Limitations and future work

* **One machine.** All numbers come from a Windows laptop with Postgres in Docker Desktop; they
  compare runs with each other, not with Cloud Run + Cloud SQL. Production's pool size and CPU
  differ, so absolute values will too.
* **CI not executed yet.** The branch is pushed, but the workflow has only been linted, not run.
  `github-actions` budgets must be calibrated from its first runs before PR latency gating.
* **Production volume unknown.** Neither the real size of `audit_logs` nor its growth rate was
  measured, so these results cannot say when the 500k/1M behaviour will apply (see §12).
* **20 of 21 actions covered.** `buffer_changed` is not seeded or filtered (§6).
* **500k tail growth across runs** was observed but not root-caused (host noise suspected:
  medians were stable).
* 1M was run once, with a profiler attached; the `pr` profile was only smoke-tested locally on 20k.
* The synthetic distribution is uniform. The real distribution of actors, actions and creators
  was not measured and is unlikely to be uniform. That would change how selective the
  actor/creator filters are.
* Future: filter-options cache when the trigger in §12 is hit; a staging-shaped run on Cloud SQL
  in a throwaway instance; trend the weekly artifacts.

## 17. What this demonstrates (assessment view)

* **Static vs behavioural QA:** Sonar and linters judge code without running it; this method runs
  the built system with real auth under concurrency and measures what users would experience —
  latency distribution, throughput, errors — *and* whether answers stay correct.
* **From issue identification to resolution:** the load test identified scaling behaviour (§10),
  `pg_stat_statements` + `EXPLAIN` identified the cause and tested each hypothesis (§11, one
  rejected), and the resolution was a documented, evidence-based decision with a revisit trigger
  (§12) — including *not* adding indexes that the evidence showed would not help.
* **Regular, measurable, automated:** a pinned tool, deterministic data, gated behaviour on PRs,
  a weekly report, retained artifacts, and calibrated regression budgets.

Commits: `89144c99` fixtures · `5a98656c` k6 scenarios · `6502d2fb` pg_stat_statements hook ·
`f7d35563` CI workflow · this document.
