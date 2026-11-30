# SCRUM-319 learnings: 32.3 [FE] Line corrections in Rincian (PBI-32)

Branch `feat/invoice-line-corrections-ui_319`, cut from `feat/adjustment-edit-delete_320` (32.4), which
already changes most of the files this subtask needs. The backend reference is 32.1,
`feat/invoice-line-corrections_317`.

All paths below are under `frontend/src/`.

## What this subtask is

PBI-32 lets an Admin correct single penalty and bonus lines of a **Final** invoice before the creator
acknowledges it. 32.1 (backend) stores the correction next to the amount Finalize froze. My job was the
Admin's side of it in the Rincian panel:

| What the Admin sees | Where it lives |
|---|---|
| **Ubah Nominal** under every penalty and performance bonus line, on a Final invoice only | `components/invoicing/breakdown-popup.tsx` (`LineControls`) |
| The inline form: **Nominal Baru (Rp)** with a "Hitungan sistem: Rp…" tip, **Alasan** with a counter, **Batal**, **Hapus dari Penalti / Bonus**, **Simpan** | `components/invoicing/line-correction-form.tsx` |
| **Kembalikan ke Hitungan Sistem** on a corrected line, behind a `ConfirmDialog` | `components/invoicing/use-line-corrections.tsx` |
| The toasts *Nominal diperbarui.*, *Baris dihapus dari penalti./bonus.*, *Nominal dikembalikan ke hitungan sistem.* | `lib/line-moves.ts` |
| The amber **Diubah Admin** pill with a *Tentang koreksi* tip: the system amount and the reason | `components/invoicing/breakdown-popup.tsx:148` |
| Penalti and Bonus Performa stay open while they can be corrected, as in the prototype | `components/creator-invoice/invoice-parts.tsx` (`expanded` on `Part`) |

What is **not** mine, and what I didn't touch: the backend (32.1), the adjustment edit and delete and
the creator's *Disesuaikan Admin* label (32.4), and the Aktivitas history of corrections.

32.1 isn't merged yet. The frontend calls its exact contract and is tested against stubs of it:
`PUT` and `DELETE /invoices/:contractId/lines/penalty/:contentId` and
`/lines/performance-bonus/:contentId/:platform`, body `{ amount, reason }`, and its error codes
(`INVOICE_ALREADY_ACKNOWLEDGED`, `INVOICE_NOT_FINALIZED`, `INVOICE_CANCELLED`,
`INVOICE_LINE_NOT_CORRECTED`, `INVOICE_LINE_NOT_FOUND`, and a 422 with `errors`). I added no field names of my own.

## The design pattern: Command

**In simple words:** instead of the hook having a separate "save", "remove" and "revert" function, each
of those moves is a small *object* that knows three things: whether to ask first, how to send itself and
what to say when it's done. One piece of code runs any of those objects the same way.

| Command-pattern role | In our code |
|---|---|
| Command (the interface) | `LineMove` in `lib/line-moves.ts:39`: `confirm`, `done`, `run()` |
| Concrete commands | `correctMove` (`:48`), `removeMove` (`:68`), `revertMove` (`:86`) |
| Receiver (does the real work) | `LineMoveReceiver` (`:14`): the server actions `correctInvoiceLine` and `revertInvoiceLine` |
| Invoker (runs any command) | `invoke()` and `run()` in `components/invoicing/use-line-corrections.tsx:125` and `:98` |

**Why it's a real use and not decoration.** The revert has to wait: it's built, then *held* while the
`ConfirmDialog` is open, and only runs if the Admin presses **Kembalikan**. A Command is exactly "a request
packed up so it can run later". The other two moves run at once, and the invoker can't tell the difference:
it reads `move.confirm` and either asks or runs. Because of that, all three share one path for the busy
flag, the toast, re-reading the invoice and showing errors.

Tests: `lib/line-moves.test.ts:88` ("asks first … and runs only when run": nothing is sent while the
dialog is open), `components/invoicing/use-line-corrections.test.tsx:229` and `:245` (Batal sends
nothing; Kembalikan sends the revert). The receiver is a `vi.fn()` stub in `line-moves.test.ts`, so the
commands are tested without any server.

## Technical learnings

### 1. Counting characters the way the backend does: Unicode code points

**What I learned.** JavaScript's `.length` doesn't count characters. It counts UTF-16 *units*, and an emoji
like 😀 is two of them: `"😀".length === 2`. `Array.from("😀")` splits a string into Unicode *code points*,
so `Array.from("😀").length === 1`. And neither matches what a person sees as one character: 👍🏽 (thumb
plus skin tone) is one picture but two code points. Counting what people see needs `Intl.Segmenter`.

**Why it mattered here.** 32.1 checks the reason with `Array.from(reason.trim()).length > 500`. If the form
counted differently from the server, the two would disagree about the same reason:
- With `.length`, the form would refuse 500 emoji that the backend accepts.
- A browser's `maxlength` attribute also counts UTF-16 units, so it would stop the textarea at **250**
  emoji. So I removed `maxlength` and cut the value myself, in code points, every time it changes
  (typing *and* pasting both go through `onChange`).
- With `Intl.Segmenter`, the form would let through 251 skin-tone emoji that the backend refuses.

| | Source | Tests |
|---|---|---|
| Validation | `lib/line-correction.ts:46` | `lib/line-correction.test.ts:110` (500 letters, 500 emoji, 250 toned thumbs accepted), `:118` (501 of each refused) |
| Input limit | `lib/line-correction.ts:89` (`limitReason`), `components/invoicing/line-correction-form.tsx:130` | `lib/line-correction.test.ts:180`, `:211` (the thumb that loses its tone at the boundary); `components/invoicing/line-correction-form.test.tsx:173` (no `maxlength`), `:183` (500 emoji kept, counter full, saved), `:199` (a 600-letter paste cut to 500), `:212` (two emoji pasted at 499: one kept) |
| Counter | `components/invoicing/line-correction-form.tsx:136` | `components/invoicing/line-correction-form.test.tsx:85` (two emoji count as two) |

**How I proved the tests mean something.** I temporarily swapped `Array.from` for `.length`, and then for
`Intl.Segmenter`. Each wrong version made specific tests fail, so they test the counting, not just run the line.

### 2. Reading money from a text box: `Number()` and the safe-integer limit

**What I learned.** `Number()` is very forgiving, which is bad for money. `Number("50.000")` is **50** (a dot
is a decimal point to JavaScript, but a thousands separator to an Indonesian). `Number("1e5")` is 100000,
`Number("0x10")` is 16, and `Number(" 5 ")` is 5. So I don't ask `Number()` whether the text is a valid
amount. I match it against plain digits first: `/^(0|[1-9]\d*)$/`.

The second part is about size. Past 2^53 (`Number.MAX_SAFE_INTEGER`), JavaScript can't hold every whole
number, so `Number("9007199254740993")` silently becomes `9007199254740992`. I first planned a
digit-by-digit comparison for the Rp10.000.000 limit, then realised a plain `Number(amount) > 10000000`
is safe for an **upper** limit. A rounded giant number is still giant, and 400 nines become `Infinity`,
which is still bigger. The value we actually send has already passed the limit, so it's always far
inside the safe range.

| | Source | Tests |
|---|---|---|
| Digits only | `lib/line-correction.ts:20` | `lib/line-correction.test.ts:59` (`-1`, `-0`, `1.5`, `12,5`, `50.000`, `1e5`, `0x10`, `Rp50000`, `007`, full-width `５`…) |
| Upper limit | `lib/line-correction.ts:43` | `lib/line-correction.test.ts:83` (one rupiah over, 11 digits, 2^53 + 1, 400 digits) |

When I replaced the regex with `Number()` + `Number.isInteger`, 7 tests failed, among them `50.000` and `1e5`.

### 3. Optimistic concurrency: re-read when the server says the screen is out of date

**What I learned.** Two people can act on the same invoice at the same time: the Admin corrects a line
while the creator presses acknowledge. One way to handle that is *pessimistic*: lock the invoice for
whoever opens it. The other is *optimistic*: let everyone act on what they last read, and have the server
refuse a write that no longer fits. 32.1 does the optimistic kind without a version number. It locks the row
only for the moment of writing, re-checks that the invoice is still Final, and answers `409` if it isn't.

**What the client has to do.** Treat a conflict as "your screen is stale". Don't retry, and don't leave a
form open that can never succeed. `readsAgain` names the refusals that mean that. The hook then closes the
form, and the panel reads the invoice again and tells the Admin why. A refusal that re-reading wouldn't
fix (a field error, a server error) stays in the form instead.

| | Source | Tests |
|---|---|---|
| Which refusals mean "stale" | `lib/line-moves.ts:107` (`MOVED_MEANWHILE`), `:120` (`readsAgain`) | `lib/line-moves.test.ts:113` |
| What the hook does with them | `components/invoicing/use-line-corrections.tsx:107` | `components/invoicing/use-line-corrections.test.tsx:348` (closes the form, `onStale` with the message), `:326` (a 422 keeps the form open instead) |

I used a `Set` for the codes, so a code like `"constructor"` can never match something inherited from
`Object.prototype`. That's tested too.

### 4. A server action is a public endpoint

**What I learned.** In Next.js, a function in a `"use server"` file looks like an ordinary import in the
component, but it's really an HTTP endpoint that anyone can call with any arguments, not only our form.
So everything the form checks has to be checked again inside the action, and every argument is untrusted.

**Where it shows.** `correctInvoiceLine` runs `validateLineCorrection` itself, so `"50.000"` sent past the
form doesn't reach 32.1 as Rp50. `linePath` builds the URL only from a UUID content id, a known part and
a known platform, so `../../finalize` or `tiktok/../../x` never become part of a path. The request body
is built field by field, so a caller can't add `systemAmount` or `actorId`.

| | Source | Tests |
|---|---|---|
| Own validation | `lib/invoice-actions.server.ts:200` | `lib/invoice-actions.server.test.ts:607` |
| Path guards | `lib/invoice-actions.server.ts:175` (`linePath`) | `lib/invoice-actions.server.test.ts:592`, `:618`, `:643` |
| Body built field by field | `lib/line-correction.ts:62` (`lineCorrectionBody`) | `lib/line-correction.test.ts:146` |

### 5. Adjusting state while rendering, instead of in an effect

**What I learned.** When one prop changes and some state has to follow it, my reflex was `useEffect`. React's
docs ("You Might Not Need an Effect") suggest something else: keep the previous prop in state, compare
while rendering, and set the new state right there. React then renders again *before* painting. With an
effect, the screen would first paint the wrong state and fix it one frame later.

**Where it shows.** Only one form may be open in the panel. When *Tambah Penyesuaian* or an adjustment's
*Ubah* opens, the host passes `locked`, and an open line form must close. With an effect there'd be one frame
with two forms. Comparing `locked` with `wasLocked` during render closes it in the same pass.

| | Source | Tests |
|---|---|---|
| Close on lock | `components/invoicing/use-line-corrections.tsx:91` | `components/invoicing/use-line-corrections.test.tsx:425` |
| The two locks in the panel | `components/invoicing/use-breakdown-popups.tsx:71` | `components/invoicing/use-breakdown-popups.test.tsx:756` |

## OWASP Top 10:2025 evidence

| Category | What I did | Code | Tests |
|---|---|---|---|
| **A01 Broken Access Control** | Only an admin, only a UUID invoice and content id, only a known part and platform make a URL. A `PUT` carries the browser's origin headers, which the backend's same-origin (CSRF) check needs. | `lib/invoice-actions.server.ts:175`, `lib/backend.server.ts:87` | `lib/invoice-actions.server.test.ts:592`, `:618`, `:643`; `lib/backend.server.test.ts:221` |
| **A05 Injection** | The *Tentang koreksi* tip draws the reason as React text. The prototype builds it as an HTML string, which would have run a reason like `<img onerror>`. | `components/invoicing/breakdown-popup.tsx:148` | `components/invoicing/breakdown-popup.test.tsx:350` (no `<img>` or `<script>` element is created) |
| **A06 Insecure Design** | The action checks the draft itself rather than trusting the form. A correction moves money and is logged, so only one is ever on its way. | `lib/invoice-actions.server.ts:200`, `components/invoicing/use-line-corrections.tsx:98` | `lib/invoice-actions.server.test.ts:607`; `components/invoicing/use-line-corrections.test.tsx:275`, `:297` |
| **A08 Software or Data Integrity Failures** | The body is `{ amount, reason }`, named one by one. What the server owns (system amount, who, when) can't be sent. | `lib/line-correction.ts:62` | `lib/line-correction.test.ts:146` |
| **A10 Mishandling of Exceptional Conditions** | 32.1's 422 keeps the form with each message under its field. A conflict re-reads the invoice. A failed request says only *Coba lagi*, never an unhandled rejection. A 500's body never reaches the screen. | `lib/line-moves.ts:120`, `components/invoicing/use-line-corrections.tsx:107`, `:116` | `lib/invoice-actions.server.test.ts:653`, `:673`, `:679`; `lib/line-moves.test.ts:113`; `components/invoicing/use-line-corrections.test.tsx:326`, `:348`, `:369` |

The RED for A10 showed the problem for real: before the `catch`, a failed request ended in an
**Unhandled Rejection** in the test run.

## RED → GREEN → REFACTOR

A commit that demonstrates an OWASP Top 10:2025 category starts with its label, e.g. `[OWASP: A01] [GREEN] …`.
A commit with no honest mapping carries no OWASP label at all.

| # | RED | GREEN | What it covers | OWASP |
|---|---|---|---|---|
| 1 | `14e6b755` | `8e532108` | Blank amount: *Nominal wajib diisi* | — |
| 2 | `0b2f8a41` | `6f031f9c` | Reason blank once trimmed: *Alasan wajib diisi* | — |
| 3 | `48117d1a` | `059301b3` | Whole rupiah from 0, matched as digits | — |
| 4 | `e75f59f8` | `92afb84a` | At most Rp10.000.000 | — |
| 5 | `36673711` | `c5baadad` | At most 500 code points | — |
| 6 | `86429cb0` | `9ffa9ee2` | `backendPut` with origin headers | A01 |
| 7 | `a55e7efa` | `b402f111` | Body built field by field | A08 |
| 8 | `ab144dfb` | `ef4a7cde` | Penalty line path | — |
| 9 | `979aa82a` | `8781abb0` | Bonus line path | — |
| 10 | `ee9a8219` | `5d05cbce` | Target guards | A01 |
| 11 | `af5c9d95` | `debcc72f` | The action validates itself | A06 |
| 12 | `cb0bbe02` | `309f186d` | `revertInvoiceLine` | A01 |
| 13 | | `94583922` [TEST] | 32.1's refusals pinned | A10 |
| 14 | `cae4a595` | `71d0badd` | `correctMove` | — |
| 15 | `18bd4f03` | `5696e05b` | `removeMove` | — |
| 16 | `c0d80f31` | `6d39078d` | `revertMove` | — |
| 17 | `f1c81b6f` | `59c7660c` | `readsAgain` | A10 |
| 18 | `8f08c00a` | `5b1c09fd` | What each line needs to be moved | — |
| 19 | `035dcea3` | `d6771a31` | *Diubah Admin* and its tip | — |
| 20 | | `772458c0` [TEST] | An injected reason stays text | A05 |
| 21 | `fb9fe585` | `b402c7bb` | The form opens filled in | — |
| 22 | `8ecb27fe` | `28f894a7` | Simpan checks first | — |
| 23 | `4a95c9b2` | `65dea843` | Hapus dari Penalti / Bonus | — |
| 24 | `8eb0f69c` | `eb161179` | Batal, busy, refusals in the form | — |
| 25 | `80849888` | `d9b2980f` | The buttons on each line | — |
| 26 | `296d9eed` | `e6bc0602` | The form under its line | — |
| 27 | `37f02d55` | `9b98c516` | `useLineCorrections` opens the form | — |
| 28 | `36266a30` | `03901420` | Simpan and Hapus through the commands | — |
| 29 | `c8219b2c` | `5b45d2f3` | The revert behind `ConfirmDialog` | — |
| 30 | `576516d9` | `310da3f5` | One move at a time | A06 |
| 31 | `30c73b3c` | `eaa869dc` | Refusals and failures | A10 |
| 32 | `684a254a` | `e1014456` | Locked by another form | — |
| 33 | `9ecb2a45` | `6722f3a9` | Penalti and Bonus stay open | — |
| 34 | `7daa8f96` | `829907cf` | `canCorrectLines`: Final only | — |
| 35 | `6a8e065a` | `84e0ca1e` | Wired into the Rincian panel | — |
| 36 | `1600e77b` | `77e8fee4` | `limitReason` | — |
| 37 | `ebdae5ed` | `b2541dd6` | The Alasan field's own limit | — |

The two `[TEST]` commits pin behaviour that code already in place gave us (the shared answer reading,
React's text escaping), so a RED would have been fake. They're there to catch a regression.

There's no REFACTOR commit. The one candidate I saw was moving the system-amount fallback from the hook into
`invoice-breakdown.ts`. It would have touched four files and their tests to save three lines, so I left it.

## Decisions I made and why

- **Hapus dari Penalti / Bonus saves 0 at once, without a confirmation** (prototype, as we decided when planning).
  It still needs a reason, because 32.1 wants one for every correction, and 0 is a correction too.
- **Revert uses the existing `ConfirmDialog`,** the project's convention (32.4 uses it too), instead of the
  prototype's inline amber box. The confirm button is the brand colour, not red: going back to what the
  system counted throws nothing away.
- **One form at a time.** A line form, an adjustment's *Ubah* and *Tambah Penyesuaian* lock each other, as
  in the prototype.
- **Specific bonus lines and lines without a content get no Ubah Nominal.** 32.1 only has routes for
  penalty lines and per-platform performance bonus lines of a content.
- **Diubah Admin shows wherever an Admin reads the lines,** in the table's popups too, so a corrected
  amount never looks like the system's.
- **The receiver reads the server actions only when a move runs,** not when the module loads. My first
  version read them at load, and two existing test suites that mock the actions module without them stopped
  loading. Reading them at call time is also how 32.4's moves do it.

## Mistakes I made and fixed along the way

- I ran Prettier over a teammate's whole test file once (`breakdown-popup.test.tsx`). I rebuilt that commit
  so it holds only my tests, because Prettier isn't enforced in this repo.
- I committed one GREEN with a type error in its test fixture and one RED with a broken regex. Both were
  amended before anything was pushed, so no commit on the branch fails type checking or doesn't run.
- `toEqual` passed a test while the message it checked was still `undefined`, because `toEqual` ignores
  `undefined` properties. I switched the validation tests to `toStrictEqual`.

## Test and coverage results

Ran in `frontend/`, in the `../tofly-ugc-management-319` worktree:

- `npx vitest run`: **300 test files, 5976 tests passed, 0 failed** (baseline on the 320 branch: the same 300 files, green)
- `npx tsc --noEmit -p .`: no errors, after `npx next typegen`. A fresh worktree has no `.next/types`, so
  `LayoutProps` is missing until Next generates it.
- `npx eslint` on every changed file: clean.
- `npx vitest run --coverage`, every source file this branch adds or changes:

| File | Stmts | Branch | Funcs | Lines |
|---|---|---|---|---|
| components/creator-invoice/invoice-parts.tsx | 100 | 100 | 100 | 100 |
| components/invoicing/breakdown-popup.tsx | 100 | 100 | 100 | 100 |
| components/invoicing/invoice-rincian.tsx | 100 | 100 | 100 | 100 |
| components/invoicing/line-correction-form.tsx | 100 | 100 | 100 | 100 |
| components/invoicing/use-breakdown-popups.tsx | 100 | 100 | 100 | 100 |
| components/invoicing/use-line-corrections.tsx | 100 | 100 | 100 | 100 |
| lib/backend.server.ts | 100 | 100 | 100 | 100 |
| lib/invoice-actions.server.ts | 100 | 100 | 100 | 100 |
| lib/invoice-adjustment.ts | 100 | 100 | 100 | 100 |
| lib/invoice-breakdown.ts | 100 | 100 | 100 | 100 |
| lib/line-correction.ts | 100 | 100 | 100 | 100 |
| lib/line-moves.ts | 100 | 100 | 100 | 100 |

Every line this branch adds or changes is covered. Across the whole frontend: 99.46% lines and 98.7% branches;
the rest is code this branch doesn't touch. I didn't change any coverage exclusion or threshold.

## Still open

- Checking against the real backend, once 32.1 (`feat/invoice-line-corrections_317`) and 32.4
  (`feat/adjustment-edit-delete_320`) are merged. This branch is then rebased on staging.
