# SCRUM-330 — Super Admin changes an Admin login email

## What it does

On Pengguna Admin, a Super Admin can change the login email (`users.email`) of an Admin. The change
needs a code emailed to the Super Admin's own current address, and that code approves this one
change only.

### Who may change whose email

| Actor                           | Target                         | Allowed                                         |
| ------------------------------- | ------------------------------ | ----------------------------------------------- |
| Super Admin                     | a regular Admin (active or not) | yes                                            |
| Super Admin                     | themselves                     | yes, and every session of theirs ends            |
| Super Admin                     | another Super Admin            | no (403 `EMAIL_CHANGE_FORBIDDEN`)               |
| Admin                           | anyone                         | no (403, `SuperAdminGuard`)                     |
| Creator                         | anyone                         | no (403, `SuperAdminGuard`)                     |
| Creator email editing           | —                              | unchanged by this ticket                        |

Another Super Admin is refused because the code proves who asked, not that the other Super Admin
agreed. The rule is checked when the code is requested and again under row locks when it is
entered, so a target promoted in between is still refused.

### What the code proves, and what it does not

The code goes to the acting Super Admin's current address, never to the new address. It proves that
the person asking controls the Super Admin account. It does not prove ownership of the new address;
that was accepted for this ticket (a second code to the new address was Option C). The read-back
step, which shows "Email Lama" and "Email Baru" before any code is sent, is where a typo is caught.

## Deviation from the Sprint 4 prototype

The prototype locks the field in Ubah Admin with "Email admin tidak bisa diubah." This ticket
reverses that on purpose for a regular Admin and for the Super Admin themselves, and keeps it for
another Super Admin ("Email Super Admin lain tidak bisa diubah."). The read-back follows the
prototype's "Ganti Email Creator?" swap, and the code step reuses the existing "Konfirmasi lewat
email" prompt without its 15-minute note, because this code approves one change, not a window.

## Flow

1. Pengguna Admin → **Ubah** → Ubah Admin shows the current email with **Ganti Email**.
2. **Ganti Email Admin**: the new address, typed once ("Kode konfirmasi dikirim ke email kamu,
   bukan ke email baru.").
3. **Ganti Email Admin?**: Email Lama (struck through) and Email Baru, and either
   "{nama} harus masuk dengan email baru. Sesi yang sedang aktif akan diakhiri." or, for yourself,
   "Sesi kamu akan diakhiri. Masuk lagi dengan email baru."
4. **Kirim Kode** opens the code prompt on the email-change challenge.
5. Another Admin: toast "Email admin diubah. Sesi {nama} diakhiri." and the list refreshes.
   Yourself: the page goes to `/login?error=email_changed` without a refresh ("Email kamu sudah
   diganti. Masuk lagi dengan email baru."). A refresh would come back 401 and read as an expired
   session, because the session is already gone.

## API

| Route                                                  | Body       | 200                                   | Refusals                                                                                                               |
| ------------------------------------------------------ | ---------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `POST /admin-users/:id/email-change`                   | `{ email }` | `{ changeId, validMinutes }`         | 401, 403 (not Super Admin, `EMAIL_CHANGE_FORBIDDEN`), 404 `ADMIN_NOT_FOUND`, 422 `errors.email`, 429 `CONFIRMATION_LIMITED`, 503 `CONFIRMATION_NOT_SENT` |
| `POST /admin-users/:id/email-change/:changeId/confirm` | `{ code }`  | `{ admin, signedOut }`; clears the session cookie when `signedOut` | 422 `CONFIRMATION_WRONG` / `CONFIRMATION_EXPIRED` / `errors.email`, 403, 409 `EMAIL_CHANGE_STALE`, 404           |

## Backend design

| Piece                                   | File                                                       |
| --------------------------------------- | ---------------------------------------------------------- |
| Challenge table (HMAC only, RLS on)     | `backend/prisma/migrations/20261202120000_admin_email_changes/migration.sql` |
| Request and confirm                     | `backend/src/admin-users/admin-email-change.service.ts`    |
| HMAC subjects, one per purpose          | `backend/src/admin-users/confirmation-subjects.ts`         |
| Code email and the notice to the old address | `backend/src/admin-users/admin-email-change-emails.ts` |
| Five requests an hour (shared)          | `backend/src/admin-users/request-limit.ts`                 |
| Super Admin row locks (shared)          | `backend/src/admin-users/admin-locks.ts`                   |
| Routes                                  | `backend/src/admin-users/admin-users.controller.ts`        |

`confirm` in order: find the live challenge of this actor for this target; take one try in its own
committed statement; recompute the HMAC from the session actor plus the stored target and address;
then one transaction claims the code, locks the Super Admins and the target, re-checks the actor,
the target role and the old email, writes Log Aktivitas (before the update), updates the email and
deletes every session of that account. After the commit it emails a notice to the old address
(no code, no hash, no new address); a failed notice is logged by `LoggingEmailSenderDecorator` and
never undoes or fails the change. The controller clears the cookie only after `confirm` resolved.

Reused as they were: the code generator, `loginCodeHasher` and its secret, `sameToken`, the ten
minute / five try / five an hour rules, `checkEmail`, `emailTaken`, `adminUserDto`, `AuditLogger`
and the `admin_changed` action, `AppSessionService.logout`, the email decorator.

## Design pattern: Strategy (frontend)

| Role              | Code                                                                  |
| ----------------- | --------------------------------------------------------------------- |
| Context           | `AdminCodePrompt` (`frontend/src/components/admin-users/admin-code-prompt.tsx`) |
| Strategy          | `CodeChallenge<T>`: `request()`, `verify(code)`, `purpose`, `note` (`code-challenge.ts`) |
| Concrete strategy | `sessionChallenge(action)`: the PBI-23 15-minute confirmation        |
| Concrete strategy | `emailChangeChallenge(adminId, email)`: one change, keeps its `changeId` |
| Chosen by         | `useAdminConfirmation` (session) and `ChangeAdminEmail` (email change) |

The prompt owns everything the admin sees: sending on open, the six boxes, the countdown, resend,
and the wrong, expired, limited and failed lines. It never asks which challenge it holds. Two
algorithms run in production at once behind one interface; that variation is why this is Strategy
and not only injection. It went in as a REFACTOR with the existing prompt tests unchanged.

## OWASP Top 10:2025

| Category | Control | Tests |
| -------- | ------- | ----- |
| A01 Broken Access Control | `SuperAdminGuard`; target rule in `assertEmailChangeable`; re-check under `lockSuperAdmins`; challenge found by id, actor and target | service spec "who may have their email changed", "asked again under the locks"; e2e "refuses nobody, an Admin, a creator, and a Super Admin aiming at another Super Admin" |
| A04 Cryptographic Failures | CSPRNG code; HMAC only; `emailChangeSubject` apart from `confirmSubject` and sign-in; `sameToken` | `confirmation-subjects.spec.ts` (real HMAC); e2e "refuses a confirmation code and a sign-in code, even with their hashes copied in" |
| A06 Insecure Design | single use, newest only, `old_email` precondition, five an hour under an advisory lock, one address one account | service specs "one use", "only the newest code", "five an hour"; e2e "applies one code once…", "gives one address to one Admin…", "sends only five codes…" |
| A07 Authentication Failures | code to the actor only; five counted tries; all target sessions ended; cookie cleared on self-change | service spec "the tries", "the code"; controller spec "Ganti Email of your own address"; e2e "signs a Super Admin out…", "refuses a sign-in code the old address got…" |
| A08 Software or Data Integrity Failures | the stored change is bound into the HMAC, so an edited row cannot be applied | service spec "refuses the right code for an address edited after the request"; e2e "refuses the right code once the stored new address was edited" |
| A09 Security Logging and Alerting Failures | `admin_changed` with old and new email, written before the update in the same transaction, never the code; notice to the old address | service spec "Log Aktivitas", "the notice to the old address" |
| A10 Mishandling of Exceptional Conditions | burn the code and 503 on a failed send; P2002 becomes 422; a failed notice never fails a committed change; a refused confirm leaves nothing half done | service specs; e2e "leaves the email, the sessions, the log and the cookie as they were…", "burns a code that could not be sent…" |

## Four learnings

1. **Dynamic linking.** The code is hashed together with the actor, the target and the exact new
   address (`emailChangeSubject`), as payment approvals are bound to amount and payee. The same six
   digits cannot approve any other change, and editing the stored row breaks the match.
2. **TOCTOU and atomic claim-and-apply.** Checking "unused" and then acting leaves a gap two requests
   can both pass. The claim is a write only one can win (`updateMany where used_at is null`), and
   the claim, re-checks, log, update and session deletion share one transaction behind ordered locks.
3. **Attempt counters that survive rollback.** The try is taken in its own committed statement before
   the change is attempted. Counted inside the change's transaction, a refused change would roll the
   count back and give unlimited guesses. The e2e test reads `attempts = 2` and `used_at = null` after
   a wrong guess and a refused right code.
4. **Cryptographic domain separation.** One secret hashes sign-in codes (under the address), session
   confirmations (`confirm:`) and email changes (`email-change:`). An address can never hold a colon,
   so no subject of one purpose equals another, and a hash copied across purposes never verifies.

## SUPER_ADMIN_EMAIL after this ticket

`SuperAdminBootstrap` acts only while no active Super Admin exists. Inside the app that state cannot
be reached: deactivation and demotion both refuse the last active Super Admin under row locks, and
nothing deletes users. It can only follow a manual database edit. In that recovery, a stale
`SUPER_ADMIN_EMAIL` would create a fresh Super Admin for the old address. No code changes: the
variable becomes a recovery address and must be updated when that Super Admin changes their email
(noted in `backend/.env.example`).

## Accepted risks

- A typo in your own new address locks you out; if you were the only active Super Admin, only a
  database fix recovers it. Keep two active Super Admins.
- Ownership of the new address is not proven (Option C was not taken).

## Coverage and how to run

Every new and modified file is at 100% statements, branches, functions and lines in the per-file
`json-summary` report; no threshold or exclusion changed. Frontend files that were below 100% before
this ticket were brought to 100% in a separate `[TEST]` commit before they were modified.

```
cd backend && npx vitest run src/admin-users --coverage
cd backend && npx vitest run --config ./vitest.config.e2e.ts test/admin-email-change.e2e-spec.ts
cd frontend && npx vitest run src/components/admin-users src/lib --coverage
```
