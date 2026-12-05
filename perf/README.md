# Tofly Performance Suite (k6)

A load / stress / spike / soak / resilience suite for the surfaces this team ships: the
executive + creator dashboards (`GET /admin/dashboard`, `GET /me/dashboard`), the bulk invoice
export (`POST /invoices/bulk-export`), and the calendar month open (the ~19 parallel page
fetches the frontend fires). Built as a **complement** to `qa/audit-logs-k6-load-testing`
(audit-log endpoints), not a replacement.

## What is here

| Path | Role | Unit tested |
|---|---|---|
| `lib/` | **Pure** planning, validation and reporting logic (no `k6/` imports) | yes (`npm test`) |
| `data/` | Deterministic perf dataset plan + session minting | plan yes, minting no (I/O) |
| `flows/` | Thin k6 executors that walk a request plan | no (k6 runtime) |
| `scenarios/` | k6 entry points: smoke, load, stress, spike, soak, resilience, bdd | no (k6 runtime) |
| `budgets/latency-budgets.json` | P95 regression budgets per machine class | validated by `lib/budgets.js` |
| `test/` | End-to-end proof of the pure layer over real HTTP | yes |

**Design rule:** anything under `lib/` and `data/` is pure — it never imports `k6/...` at module
top level. The k6-only imports live in `flows/` and `scenarios/`, which are thin adapters. This is
why the logic is unit-testable with plain Node (`npm test`, zero dependencies) and why a new
endpoint is one request-plan entry, not a new client.

## Running

```bash
cd perf
npm test                 # unit + end-to-end tests for the pure layer (node --test, no install)
# with k6 installed and a seeded backend running:
npm run perf:smoke       # 1 VU sanity, every endpoint 200 + valid shape
npm run perf:load        # open model, constant arrival rate
npm run perf:stress      # ramping arrival rate to the breaking point
npm run perf:spike       # sudden burst + recovery
npm run perf:soak        # long run, leak watch
npm run perf:resilience  # authz + limit-abuse probes
npm run perf:bdd         # k6chaijs BDD assertions over the dashboard contract
```

Environment (never committed): `BASE_URL`, `K6_ADMIN_COOKIE` / `K6_CREATOR_COOKIE` (see
`data/create-sessions.mjs`), `SEED_ROWS`, `SEED_CREATORS`, `ENFORCE_PERF`, `BUDGET_ENV`,
`REPORT_DIR`, `REPORT_LABEL`, `GIT_SHA`, `TEST_ENV`.

## Reports

Each run writes `results/summary.json` + `results/<label>.report.md` through `lib/summary.js`.
The report lists per-endpoint requests, req/s, avg/median/p95/p99/max, HTTP failure rate and
checks passed — the format the team's other perf reports use.

See `docs/perf/k6-load-testing.md` for the methodology, the before/after experiment, and the
literature mapping.
