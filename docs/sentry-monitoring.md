# Sentry monitoring for my features: Deadline Buffer and Log Aktivitas

Branch `improvement/sentry-monitoring`, based on `origin/staging` at `94a12376` (5 Dec 2026). Author: EvelynOct.

What this adds: Sentry spans and one Sentry event for the two backend features I built for PBI-23, the Deadline
Buffer setting (SCRUM-298) and the Log Aktivitas API (SCRUM-296), plus alert rules on staging that match them.
Every signal goes through the team's one Sentry helper, `backend/src/monitoring/security-events.ts`, and was written
test first.

## 1. What was already monitored (teammates' work)

| Commit                 | Author             | What it does                                                                                                                                                    |
| ---------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `9fce9d88`             | wilsonsangpedagang | Sentry for the backend: errors, traces, a custom `jakartaDay` span (`instrument.ts`)                                                                            |
| `2755d5cf`             | kingfrog711        | Labels events `staging` or `production` from the deploy                                                                                                         |
| `dbb64e08`             | kingfrog711        | Sends errors and traces without bodies, cookies, local variables or OAuth codes                                                                                 |
| `097479cd`, `fe4c608c` | kingfrog711        | `security-events.ts`: `reportSecurityEvent` (Super Admin code lock-outs, rate limits), `reportDeliveryFailure`, `monitored()`, and the `review-queue.list` span |

In Sentry, rule 6441075 "Security event (admin confirmation) on staging" emails the team on any event tagged
`security_event`. It is not mine; my rule 1 below follows its pattern.

None of this watched the Deadline Buffer or Log Aktivitas.

## 2. Where my earlier work was, and how it got here

On 3 Dec I built Deadline Buffer monitoring on `qa/deadline-buffer-monitoring` (13 commits, never pushed). I found it
on 7 Dec by searching every local branch, worktree and stash:

```bash
git log --branches --not --remotes --author=evelyne.aritonang72@gmail.com \
  -G 'Sentry|monitored\(|reportSecurityEvent|captureMessage|startSpan' --format='%h %ad %D %s' --date=short
git worktree list; git stash list
```

What I did with each part:

| Part                                                                                            | Commits                                         | Kept?                                                                                 |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| Span helpers with an outcome label, one-line JSON events (`operation-telemetry.ts`)             | `3f313962`, `4c234be4` → `21c6c0ac`, `9dda3ecf` | Yes, cherry-picked with my authorship                                                 |
| Deadline Buffer spans, outcome events and privacy tests                                         | `71556b8e`, `2e1600e3` → `0ab41396`, `d40b7533` | Yes                                                                                   |
| The window verdict at Tambah Konten and content edit                                            | `be328baf`, `ba621cd5` → `62ef41f4`, `e9b79a92` | Yes                                                                                   |
| e2e: save events follow the commit and carry no audit data                                      | `175991ed`, `33ce53bc` → `5ddf9660`, `4cfb8d3a` | Yes                                                                                   |
| Trace every Deadline Buffer request at 100%                                                     | `9c096ebb`                                      | No: marked optional, and it changes sampling for the whole backend                    |
| Google Cloud log-based metrics, alert policies, dashboard and their scripts (`ops/monitoring/`) | `db039e82`, `35ac383b`, `d24cc11f`              | No: never provisioned, and not Sentry. A follow-up if the team wants Cloud Monitoring |
| Its own doc                                                                                     | `476b416b`                                      | No: replaced by this one                                                              |

Then, on this branch:

- `0cdec0e5` [REFACTOR]: my helper called `Sentry.getActiveSpan()` itself. I moved that call (`markSpan`) into
  `security-events.ts`, so that file stays the only place a feature's monitoring reaches `@sentry/nestjs`. My span
  helper already used the team's `monitored()`.
- `5524c63f` [STYLE]: the Prettier formatting `d24cc11f` had applied to the helper.

## 3. What I added and why

| Signal                                                                       | Kind                             | Where                                             | Labels                                                                                                                                                          | Why it matters for Tofly                                                                                                    |
| ---------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `deadline-buffer.current`, `deadline-buffer.view`, `deadline-buffer.replace` | Spans (3 Dec work)               | `DeadlineBufferService`                           | `monitoring.component`, `monitoring.operation`, `monitoring.outcome` (`success` / `changed` / `unchanged` / `error`), `monitoring.error_type` (class name only) | The buffer feeds every scheduling path: a failed or slow read blocks Tambah Konten, content edit and proposals for everyone |
| `deadline_window.outcome`                                                    | Span attribute (3 Dec work)      | Tambah Konten, content edit                       | `valid` / `too_early` / `too_late`                                                                                                                              | Shows how often the buffer refuses a deadline, so a buffer change that suddenly refuses many is visible                     |
| **`deadline_buffer.changed`**                                                | Sentry event, level `info` (new) | `DeadlineBufferService.replace`, after the commit | tag `config_change`, tag `component`, `user.id` (internal id)                                                                                                   | One change moves every creator's future deadlines. The team should hear about each one                                      |
| **`audit_logs.list`**                                                        | Span (new)                       | `AuditLogsService.list`                           | `audit_logs.filter_count`, `audit_logs.page`                                                                                                                    | `audit_logs` is append-only, so this read only gets slower. My k6 runs showed where it starts to hurt                       |
| **`audit_logs.filter_options`**                                              | Span (new)                       | `AuditLogsService.filterOptions`                  | none                                                                                                                                                            | Two `GROUP BY`s over the whole table: the most expensive read in the k6 runs                                                |

The 3 Dec work also writes one JSON line per failed read and per save to stdout. Cloud Run sends those to Cloud
Logging, but nothing reads them until the log-based metrics are provisioned.

## 4. Privacy decisions

| Never sent                                        | Why                                                                                           | Where it is tested                                                                                                                     |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| The buffer's old and new values                   | They are in Log Aktivitas, with who changed them. Sentry is not a second audit log            | `deadline-buffer-telemetry.spec.ts` ("puts no actor, value, date, email or error message ..."), which now also checks the Sentry event |
| An email, a name, a session, a date, a creator id | Person data stays out of a third-party service (OWASP A09:2025, A02:2025)                     | Same test, with those strings planted in errors and data                                                                               |
| An error's message                                | It can quote an email or a stored value. Only the error's class name is kept                  | `operation-telemetry.spec.ts`                                                                                                          |
| A Log Aktivitas filter's values                   | Actor and creator filters hold user and creator ids. Only how many filters are active is sent | `audit-logs.service.spec.ts` ("times a page of the list ...")                                                                          |
| Who acted, on a span                              | Only the change event carries `user.id`, as the team's security events do                     | `deadline-buffer-telemetry.spec.ts`                                                                                                    |

A change made behind the local development sign-in has no user, so the event carries no `user` at all rather than a
placeholder.

**Email code request (SCRUM-240) is not monitored here, on purpose.** Its whole design is that a registered and an
unknown email look the same from outside (`docs/SCRUM-240-learnings.md`). A span tag like "code sent" would tell them
apart again inside Sentry, and even timing differences could. I left it out rather than risk that.

## 5. Alert rules (Sentry, created 7 Dec 2026)

All on project `tofly-ugc-management-server`, environment `staging`, owner me. Nothing fires until this branch is
deployed to staging.

| #   | Sentry id        | Name                                              | Condition                                                                                                 | Action                             | Reason for the threshold                                                                                                                                                                                 |
| --- | ---------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Alert 6467523    | Deadline Buffer changed (staging)                 | Every event tagged `config_change` = `deadline_buffer.changed`                                            | Email the team, on every change    | A change is rare and deliberate, and it moves every creator's deadlines, so each one is worth an email                                                                                                   |
| 2   | Alert 6467524    | Deadline Buffer error (staging)                   | A new or regressed issue whose `stacktrace.module` contains `deadline-buffer`                             | Email me, at most every 5 minutes  | A failed buffer read blocks content scheduling for everyone                                                                                                                                              |
| 3   | Monitor 11183409 | Deadline Buffer replace P95 > 500 ms (staging)    | `p95(span.duration)` of `span.name:deadline-buffer.replace` > 500 ms over 5 minutes                       | Through alert 6467526              | A save takes an advisory lock. A slow save means saves are waiting on each other                                                                                                                         |
| 4   | Monitor 11183412 | Log Aktivitas list P95 (staging)                  | `p95(span.duration)` of `span.name:audit_logs.list` over 10 minutes: warning > 500 ms, critical > 1000 ms | Through alert 6467526              | k6 on this endpoint (`qa/audit-logs-k6-load-testing`): P95 < 50 ms at 100k rows, about 80–100 ms at 500k, 0.8–1.3 s at 1M. 500 ms means the table is approaching the 1M-row range; 1 s means it is there |
| 5   | Alert 6467526    | Deadline Buffer / Log Aktivitas latency (staging) | Monitor 3 or 4 triggers                                                                                   | Email me, at most every 30 minutes | –                                                                                                                                                                                                        |

Earlier, local-only rules from 3–4 Dec, kept as evidence of the first round: alert 6451958 "Deadline Buffer error
(local-evelyn)" (it fired on 3 Dec), monitor 11152109 with alert 6451960 "Deadline Buffer replace P95 > 500 ms", and
dashboard 10966573 "Deadline Buffer Monitoring" (5 widgets).

## 6. Test evidence

| Commits                               | What they prove                                                                                                                                                              |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `21c6c0ac` → `9dda3ecf`               | The span helper labels how a call ended, and telemetry can never change a result or the error a caller sees                                                                  |
| `0ab41396` → `d40b7533`               | Deadline Buffer spans, outcome events and the privacy test                                                                                                                   |
| `62ef41f4` → `e9b79a92`               | One window verdict per Tambah Konten and content edit request                                                                                                                |
| `5ddf9660`, `4cfb8d3a`                | On Postgres: a save's event follows the commit and omits audit data                                                                                                          |
| `6c8dbf3f` [RED] → `5119ab74` [GREEN] | `deadline_buffer.changed` is reported once per committed change, after the Log Aktivitas entry, with the Super Admin's id only. Nothing for an unchanged or rolled-back save |
| `8da7e2d8` [RED] → `7ef260b0` [GREEN] | `audit_logs.list` is labelled with the filter count and page only, and `audit_logs.filter_options` with nothing                                                              |

Checks run on 7 Dec in `backend/`, against a disposable Postgres 17 prepared as CI prepares it:

| Command            | Result                                                                                                                                                                                                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`     | passes                                                                                                                                                                                                                                                                                                                          |
| `npm run test:cov` | 290 files, 5060 tests passed; 100% statements, branches, functions and lines, so the 100% gates on `src/audit-logs` and `src/deadline-buffer` still hold                                                                                                                                                                        |
| `npm run test:e2e` | 728 passed, 24 skipped, 2 failed in 2 files that this branch does not touch, both because of my machine: `data-api-access.e2e-spec.ts` needs `MIGRATOR_DB_URL` (CI sets it; I did not), and `seed-profiles.e2e-spec.ts` runs the `psql` program, which is not installed on my Windows machine. CI runs both on the pull request |

## 7. Evidence from Sentry (after deploy)

The rules exist now, but staging only sends these signals once this branch is merged and deployed.

- [ ] TODO(evelyn): screenshot of a `deadline_buffer.changed` event in staging, showing the `config_change` tag and
      only a user id.
- [ ] TODO(evelyn): screenshot of the email from alert 6467523 after changing the buffer on staging on purpose
      (change it, then change it back: both are real changes and both show in Log Aktivitas).
- [ ] TODO(evelyn): screenshot of Explore → Traces filtered to `span.name:audit_logs.list` on staging, with the
      `audit_logs.filter_count` attribute.
- [ ] TODO(evelyn): screenshot of monitors 11183409 and 11183412 with data.

## 8. Follow-ups, not done here

- The Google Cloud log metrics and alert policies from 3 Dec (`ops/monitoring/` on `qa/deadline-buffer-monitoring`).
- Frontend sign-in screens (SCRUM-242): client errors tagged by step.
- The email change (SCRUM-330): it is not on staging yet (PR #296).
