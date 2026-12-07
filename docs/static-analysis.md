# Static analysis beyond SonarCloud: import rules, dead code and bundle size

Branch `improvement/static-analysis`, based on `origin/staging` at `94a12376` (5 Dec 2026). Author: EvelynOct.

Three tools that read the source or the build output, never the running app: **dependency-cruiser**
(rules on the whole import graph), **knip** (exports and files nothing uses) and the **Next.js build
output with `next analyze`** (how much JavaScript each page sends). For each: what it found in my
code, what I fixed, and the numbers before and after.

## 1. What already guards quality

These were in place before this branch. None of them is mine to claim.

| Guard | Where | Set up by |
|---|---|---|
| SonarCloud with a quality gate on every PR | `sonar` jobs in `.github/workflows/backend.yml` and `frontend.yml` | Bastian |
| Oxlint (backend) | `backend/.oxlintrc.json`, `npm run lint` | the team |
| ESLint with `eslint-config-next` (frontend) | `frontend/eslint.config.mjs`, `npm run lint` | the team |
| TypeScript in strict mode | both `tsconfig.json` files | the team |
| Coverage thresholds, 100% on chosen modules | `backend/vitest.config.ts`, `frontend/vitest.config.ts` | the team, and me for my own modules |

What these cannot see:

- **A linter reads one file at a time.** It cannot tell that two files import each other, or that an
  export is never imported anywhere.
- **SonarCloud has no rule for the app's own layering.** For example, it has no rule that only
  `src/monitoring` may talk to Sentry.
- **None of them measures what a page costs the browser.**

## 2. Tools added and why

| Tool | Version | Measures | Adds, beyond the guards above |
|---|---|---|---|
| dependency-cruiser | 18.9.0 | Rules on imports across the whole graph | Import cycles, and the layering the team agreed on, checked over every file at once |
| knip | 6.40.0 | Exports, files and dependencies nothing uses | Dead code that a one-file linter cannot see |
| `next build` + `next analyze` | Next.js 16.4.3 | JavaScript each route sends on first load, and what it is made of | The performance part, measured from the build without running the app |

**dependency-cruiser** builds the import graph of `backend/src` (660 modules) and `frontend/src`
(688), then checks rules against it. The rules came from two places:

- **What the docs already state.** `docs/SCRUM-240-learnings.md` says the sign-in services reach the
  database only through ports. The Sentry work (`docs/sentry-monitoring.md`) keeps Sentry calls in
  `src/monitoring`.
- **Rules any project wants.** No import cycles. Production code never imports a test. Production
  code never needs a devDependency.

Two frontend rules are only proposals, because the repo documents no frontend layering:

- `lib-not-to-components`: `src/lib` never imports a component.
- `ui-not-to-features`: `src/components/ui` never imports a feature folder.

Cycles are counted twice:

- **All cycles.**
- **Runtime cycles only**, ignoring `import type` lines, which TypeScript erases at compile time. Only
  a runtime cycle can make one module see another before it has finished loading.

**knip** reads the same graph with the test files counted as users, and lists exports and types no
other file imports.

- **Why 6.40.0.** knip 6.53.0, the latest, needs a parser binary that Windows Application Control on
  my machine refuses to load. 6.40.0 uses an older build of the same parser, which loads.

**Bundle size.**

- **Why not `@next/bundle-analyzer`.** It only works with webpack builds, and this app builds with
  Turbopack.
- **Why not the build's route table.** Next 16 stopped printing per-route sizes after a build.
- **What I used instead.** I read the build's manifests directly. "First Load JS" for a route is the
  shared runtime (`build-manifest.json` → `rootMainFiles`) plus every chunk its layouts and page load
  (`page_client-reference-manifest.js` → `entryJSFiles`), compressed with gzip level 9, which is how
  Next 15 reported it.
- **What fills each route.** `next analyze --output`, Next 16's own analyzer for Turbopack, shows which
  packages make up each route's JavaScript.

## 3. Method

**Scope.** My modules are the 95 source files where I wrote at least half of the lines on
`origin/staging`, by `git blame`, tests excluded. Most of them are in:

- `backend/src/audit-logs`, `deadline-buffer`, `rate-formula`, `auth/email`, `auth/session`
- parts of `contents` and `invoices`
- `frontend/src/components/auth`, `executive-dashboard`, `content-plan`, `shell`, `ui`
- several `frontend/src/lib` files

The routes are the 7 pages that render my components:

- `/login`
- `/admin/dashboard`, `/admin/content-plan`, `/admin/invoicing`, `/admin/creators/[id]`
- `/creator/dashboard`, `/creator/tasks`

**Who owns a finding.** A file can be mostly mine while one import in it is a teammate's. So for each
dependency-cruiser finding I blamed the exact import line, and counted it as mine only if I wrote
that line.

**Commands**, the same before and after:

```bash
# dependency-cruiser 18.9.0, with typescript 6.0.3 installed next to it so .ts files are read
cd backend  && depcruise --config backend.dependency-cruiser.cjs  --output-type json src
cd frontend && depcruise --config frontend.dependency-cruiser.cjs --output-type json src
# knip 6.40.0, default configuration (its vitest, next and nest plugins find the entry files)
cd backend  && knip --reporter json --no-progress
cd frontend && knip --reporter json --no-progress
# bundle
cd frontend && next build && node route-js-size.mjs .       # First Load JS per route
cd frontend && next analyze --output                         # what each route is made of
```

The two config files and the two helper scripts (`route-js-size.mjs`, `route-packages.mjs`) are
not in the repo yet; see section 7. The raw JSON reports are kept outside git in `reports/static/`.

**How a finding was judged:**

- **fix:** it is in my code and changing it makes the code clearer or smaller without changing what it does.
- **false positive:** the tool is wrong about this case.
- **accepted:** the tool is right, but the cost of changing it is not worth it, or the code is a
  teammate's. The reason is given.

No rule was switched off and nothing was suppressed.

## 4. Findings

### dependency-cruiser

All modules, before:

| Rule | Backend | Frontend |
|---|---|---|
| `no-runtime-circular` | 1 | 0 |
| `no-circular` (including type-only) | 15 | 11 |
| `sentry-only-through-monitoring` | 1 | – |
| `email-sign-in-through-ports` | 0 | – |
| `no-test-code-in-production` | 0 | 1 |
| `not-to-dev-dep`, `no-unresolvable` | 0 | 0 |
| `lib-not-to-components` (proposed) | – | 8 |
| `ui-not-to-features` (proposed) | – | 3 |

Of the 66 imports behind these findings, I wrote 12. Triage of those 12, and of the findings in
other people's code that touch my work:

| # | Finding | Verdict | Reason |
|---|---|---|---|
| D1 | **Runtime cycle `creators/evergreen.ts` ↔ `deadline-buffer/deadline-window.ts`**, both imports from my commits `253c0033` and `eca77bc6`. The only runtime cycle in either app | **fix** | `evergreen.ts` even carried a comment explaining why the cycle happened to work. It works only because both sides call each other inside functions, never while loading |
| D2 | `invoices/invoice-rows.ts` → `dto/invoice-list.dto.ts`, part of the invoice cycles | accepted | My import is `import type` and disappears at compile time. The runtime part of those cycles runs through teammates' `invoice-component.ts` and `line-correction.ts` |
| D3 | 5 frontend imports in type-only cycles: `lib/content-plan.ts` → `task-calendar.ts`, `lib/line-correction.ts` ↔ `invoice-breakdown.ts`, `lib/creator-detail.ts` → `early-end-display.ts` → `contract-extension.ts` | accepted | Every one of these cycles is type-only, so there is no load-order effect. Each also includes a teammate's file |
| D4 | `lib/creator-calendar.ts` and `lib/creator-detail.ts` import from components (the `Tone` type, `PRODUCTIVITY_TONES`) | accepted | A proposed rule, not a documented one. Teammates' `lib` files do the same 6 times; it is a team decision |
| D5 | `components/ui/tab-choice.tsx` → `filters/filter-controls`, `components/ui/panel.tsx` → `shell/place-icon` | accepted | Same reason as D4 |
| – | `lib/creator-invoice-api.fixture.ts` → `invoice-api.fixture.ts` | false positive | Both are test fixtures. The rule should leave fixtures out of its `from` side |
| – | `contents/content-list.service.ts` imports `@sentry/nestjs` directly | not mine | A teammate's file. It works, but its Sentry calls skip the privacy rules in `security-events.ts`. Reported here for its owner |

### knip

All files, before:

| Kind | Backend | Frontend |
|---|---|---|
| Unused exports | 65 | 33 |
| Unused exported types | 66 | 33 |
| Unused files | 4 | 0 |
| Duplicate exports | 0 | 1 |
| Unlisted / unused dependencies and binaries | 6 | 1 |

In my files: 6 + 1 exports, 11 types, 1 duplicate.

| # | Finding | Verdict | Reason |
|---|---|---|---|
| K1 | 6 constants exported but used only in their own file: `AUDIT_LOG_PAGE_SIZE`, `MAX_VIDEO_LINK_LENGTH`, `FINALIZE_SYNC_DEADLINE_MS`, `LAST_SYNC_LOG`, `CODE_SENT_MESSAGE`, `SESSION_CONFIG` | **fix** | Checked by hand: no other file, test or e2e uses them |
| K2 | 11 types used only in their own file: content events (3), rate formula (6), last sync (2) | **fix** | Same check. The build, which also emits `.d.ts` files, still passes without them |
| K3 | `RESEND_AFTER_SECONDS` in `components/auth/email-code-sign-in.tsx` | **fix** | The admin prompt has its own constant with the same name and value (`admin-code-prompt.tsx`). Sharing one would be a design change for its owner |
| K4 | `PillSelect` and `FilterRadio`, aliases of `FilterSelect` in `filters/filter-controls.tsx` | accepted | A teammate added them on purpose in `77fed80a`, so three of their filter bars keep their names. A test checks they are the same control |

### Bundle

First Load JS (gzip) of my 7 routes, before:

| Route | First Load JS | From my files | Biggest single part |
|---|---|---|---|
| `/login` | 253.8 kB | 5.1 kB | the shared runtime, 231.9 kB |
| `/creator/dashboard` | 250.9 kB | 6.4 kB | the shared runtime |
| `/admin/dashboard` | 363.8 kB | 4.2 kB | recharts and d3, about 100 kB |
| `/admin/content-plan` | 416.6 kB | 9.0 kB | the revision note editor, Tiptap/ProseMirror |
| `/creator/tasks` | 420.8 kB | 6.7 kB | the same editor |
| `/admin/invoicing` | 435.7 kB | 8.4 kB | the same editor |
| `/admin/creators/[id]` | 435.1 kB | 13.6 kB | the same editor |

| # | Finding | Verdict | Reason |
|---|---|---|---|
| B0 | My 17 client components | nothing to fix | Each one uses state, effects, event handlers or URL hooks, so none can become a server component. None imports a heavy package |
| B1 | The rich text editor (Tiptap/ProseMirror) loads with the page on 6 routes, before anyone opens a note form | **fix**, agreed with the owners' names in the commit | Anindya's and Kania's `revision-note` field. I checked first: none of my files imports the panel or form that pulls it in, so the fix could not be in my code |
| B2 | recharts on `/admin/dashboard` | accepted | Gunata's stacked bar chart, which is drawn as soon as the page opens, so lazy-loading it would only delay it. Left to its owner |
| B3 | Sentry Session Replay, 38.8 kB on every route | accepted | Team configuration (`instrumentation-client.ts`), not mine |

## 5. Fixes

| Commit | What changed | Why it is better to maintain |
|---|---|---|
| `2f6584b6` | `readableDay` moved, unchanged, from `evergreen.ts` into `creators/readable-day.ts`. `deadline-window.ts` imports it from there. `evergreen.ts` re-exports it, so its 6 other callers did not change. The function is Bastian's; only its file changed | The deadline rules no longer depend on the onboarding rules that depend on them. Either file can now be loaded, tested and changed without the other being half-loaded. The comment that explained the trick is gone with the trick |
| `bd904b83` | `export` removed from the 6 constants and 11 types of K1 and K2 | Each module's public surface is now what other code really uses, so a reader knows which names are safe to change |
| `9aa671da` | `export` removed from `RESEND_AFTER_SECONDS` (K3) | Same |
| `05f40483` | The revision note field loads the editor with `next/dynamic` when a note form opens. Until it arrives, the field shows the same 190 px box the editor already showed while Tiptap set itself up, so nothing on the page moves. The box's classes moved into `rich-note-frame.ts` so both use one definition. `follow-up-form.test.tsx` gets a mock that hands its editor stand-in through `next/dynamic` at once; no assertion changed | The editor's 124.7 kB is downloaded by the people who write a note, not by everyone who opens the page |

Every commit is a `[REFACTOR]`. None changes what a page or endpoint does, and the existing tests
pass unchanged. The one exception is the mock line in the follow-up form test, needed because its
editor stand-in now arrives through `next/dynamic`.

## 6. Impact

### Bundle size, the performance part

First Load JS (gzip), `next build` before and after on the same machine with the same command:

| Route | Before | After | Difference | |
|---|---|---|---|---|
| `/admin/content-plan` | 416.6 kB | 292.6 kB | −123.9 kB | −29.7% |
| `/admin/creators/[id]` | 435.1 kB | 312.3 kB | −122.8 kB | −28.2% |
| `/admin/invoicing` | 435.7 kB | 313.0 kB | −122.7 kB | −28.2% |
| `/creator/tasks` | 420.8 kB | 298.2 kB | −122.6 kB | −29.1% |
| `/admin/performance` | 409.4 kB | 286.8 kB | −122.5 kB | −29.9% |
| `/creator/payments` | 418.2 kB | 295.9 kB | −122.3 kB | −29.2% |
| `/login` | 253.8 kB | 254.6 kB | +0.7 kB | +0.3% |
| `/creator/dashboard` | 250.9 kB | 251.6 kB | +0.7 kB | +0.3% |
| `/admin/dashboard` | 363.8 kB | 364.0 kB | +0.2 kB | +0.1% |
| every other route | – | – | +0.7 kB | +0.3% |

- **Where the 0.7 kB comes from.** It is `next/dynamic`'s loader, added to the shared runtime
  (231.9 → 232.7 kB), so every route pays it once.
- **Where the editor went.** It is now one chunk of 124.7 kB that only a note form asks for. No
  route's first load contains it.
- **What this means for users.** Less JavaScript to download, parse and run before the page can be
  used. This is a measurement of the build, not of a browser, so it says nothing about seconds (see
  section 8).
- **My K1–K3 and D1 fixes moved no bundle number:** they touch backend code, or a frontend constant
  that was already in the same chunk.

### Import rules and dead code

| Measure | Before | After |
|---|---|---|
| Runtime import cycles, both apps | 1 | **0** |
| All import cycles, backend | 15 | 14 |
| All import cycles, frontend | 11 | 11 |
| dependency-cruiser findings from imports I wrote | 12 | 10 (all accepted, section 4) |
| knip unused exports in my files | 7 | **0** |
| knip unused types in my files | 11 | **0** |
| knip unused exports, backend overall | 65 | 59 |
| knip unused types, backend overall | 66 | 55 |
| knip unused exports, frontend overall | 33 | 31 as reported, **32 in fact** |

Why 32 in fact: knip stopped reporting `LINK_ADDRESS_INVALID` in `rich-note-editor.tsx`. Nothing
changed about that export. knip reads `import("./rich-note-editor").then((module) => …)` as using
every export of the module. It is still unused; it is the editor owners' to remove.

### Tests

Run on 7 Dec 2026 after the last fix. Backend e2e ran against a disposable Postgres 17, prepared the
way CI prepares it.

| Check | Result |
|---|---|
| Backend `npm run lint` | passes |
| Backend `npm run test:cov` | 288 files, 5014 tests passed. 100% statements, branches, functions and lines |
| Backend `npm run build` (emits `.d.ts`, so a type that must stay exported would fail here) | passes |
| Backend `npm run test:e2e` | 734 passed, 19 skipped. `seed-profiles.e2e-spec.ts` could not run because it calls the `psql` program, which is not installed on my machine; CI runs it |
| Frontend `npm run lint` | passes |
| Frontend `npm run test:cov` | 6159 passed, 2 failed in `invoice-table.test.tsx`. Those 2 already fail on `staging` from an earlier merge; this branch does not touch that file |
| Frontend coverage of the changed folders (`revision-note`, `auth`) | 100% statements, branches, functions and lines |

### SonarCloud

- [ ] TODO(evelyn): screenshot of SonarCloud for my modules before this branch (bugs, code smells,
  cognitive complexity, duplication), and of the PR's quality gate after.

## 7. Making it regular

So far this ran by hand. Proposed next, not yet added, because the workflow files and dependencies
are shared:

- `backend/.dependency-cruiser.cjs` and `frontend/.dependency-cruiser.cjs`: the rule sets above, with
  the fixture false positive fixed and the two proposed frontend rules as warnings.
- `frontend/scripts/route-js-size.mjs`: the First Load JS report, so any PR can compare its routes
  with `staging`.
- npm scripts `analyze:deps` and `analyze:dead-code` in both apps.
- A separate `.github/workflows/static-analysis.yml`, not an edit of `backend.yml` or `frontend.yml`.
  It would fail a PR on a new runtime cycle or a broken documented rule, and post the knip counts and
  the per-route First Load JS next to `staging`'s.
- Adding dependency-cruiser and knip as devDependencies needs the team's agreement first.

## 8. Limits

- **Size is not speed.** First Load JS is bytes from the build. How long a page takes also depends on
  the network, the device, caching and the server, and none of that is measured here. Lab or field
  measurements would be the next step, and they are not static analysis.
- **The editor still costs the same when it is used.** A note form now downloads 124.7 kB when it
  opens. Most visits to these pages never open one.
- **The proposed rules are only proposals.** The rules come from the docs where they exist, and from
  me where they do not. A finding against a proposed rule is a question for the team, not a defect.
- **knip has blind spots.** It cannot see uses made by name at runtime (Nest injection tokens
  resolved by string, for example), and it misread one dynamic import (section 6). Every export I
  removed was checked by hand.
- **Ownership is approximate.** It comes from `git blame` on the current lines. A file moved or
  reformatted by someone else can show the wrong author.
