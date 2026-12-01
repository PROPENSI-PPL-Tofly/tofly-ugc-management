// "Ganti Email" on Pengguna Admin (SCRUM-330): a Super Admin changes the login email of a regular
// Admin, or their own, after a code emailed to their own current address. The code is bound to
// that one change, so it is a dedicated challenge and not the 15-minute session confirmation that
// covers role changes and deactivations (PBI-23).

import {
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogger,
  type AuditActorReader,
  type AuditWriter,
} from '../audit/audit-logger.js';
import { CODE_LIFETIME_MINUTES } from '../auth/email/code-request.service.js';
import {
  MAX_CODE_ATTEMPTS,
  attemptsLeft,
} from '../auth/email/login-code-check.js';
import { generateLoginCode } from '../auth/email/login-code-generator.js';
import type { LoginCodeHasher } from '../auth/email/login-code-hash.js';
import { sameToken } from '../auth/google/callback.js';
import type { AdminRole } from '../auth/google/ports.js';
import { unauthenticated } from '../auth/creator-request.js';
import type { EmailSender } from '../email/email-sender.js';
import {
  emailChangeCodeEmail,
  emailChangedNotice,
} from './admin-email-change-emails.js';
import {
  ADMIN_USER_SELECT,
  adminLabelOf,
  adminNotFound,
  adminUserDto,
  emailTaken,
  isDuplicate,
  type AdminUserRow,
} from './admin-users.service.js';
import type { AdminUserDto } from './dto/admin-user.dto.js';
import { emailChangeSubject } from './confirmation-subjects.js';
import { expired, isLive, type CodeRow } from './admin-confirmation.service.js';
import {
  lockSuperAdmins,
  refuseUnlessStillSuperAdmin,
  type LockingTransaction,
} from './admin-locks.js';
import { refuseOverHourlyLimit } from './request-limit.js';

const MINUTE_MS = 60_000;

/** A stored challenge: the change it approves and the state of its code. */
export interface EmailChangeRow extends CodeRow {
  actor_id: string;
  target_id: string;
  old_email: string;
  new_email: string;
}

const CHANGE_SELECT = {
  id: true,
  actor_id: true,
  target_id: true,
  old_email: true,
  new_email: true,
  code_hash: true,
  expires_at: true,
  attempts: true,
  used_at: true,
} as const;

/** What the rules need to know about the account whose email would change. */
export interface EmailChangeTarget {
  id: string;
  name: string | null;
  email: string;
  is_admin: boolean;
  admin_role: AdminRole | null;
}

export interface EmailChangeUsers {
  findUnique(args: object): Promise<unknown>;
}

export interface EmailChangeRows {
  count(args: object): Promise<number>;
  create(args: object): Promise<{ id: string }>;
  findFirst(args: object): Promise<unknown>;
  updateMany(args: object): Promise<{ count: number }>;
}

/** What a request and an applied change do on one transaction. */
export type EmailChangeTransaction = {
  admin_email_changes: EmailChangeRows;
  users: EmailChangeUsers & { update(args: object): Promise<AdminUserRow> };
  app_sessions: {
    deleteMany(args: { where: { userId: string } }): Promise<unknown>;
  };
  $executeRaw(
    query: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<number>;
} & LockingTransaction &
  AuditWriter &
  AuditActorReader;

export interface EmailChangeClient {
  users: EmailChangeUsers;
  admin_email_changes: EmailChangeRows;
  $queryRaw<T>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  $transaction<T>(work: (tx: EmailChangeTransaction) => Promise<T>): Promise<T>;
}

const TARGET_SELECT = {
  id: true,
  name: true,
  email: true,
  is_admin: true,
  admin_role: true,
} as const;

function addMinutes(moment: Date, minutes: number): Date {
  return new Date(moment.getTime() + minutes * MINUTE_MS);
}

/**
 * The rule, asked when the code is requested and again under the row locks when it is entered: a
 * regular Admin's email, active or not, or the Super Admin's own. Another Super Admin's never: the
 * code proves who asked, not that the other Super Admin agreed (OWASP A01:2025).
 */
export function assertEmailChangeable(
  actorId: string,
  target: EmailChangeTarget | null,
): asserts target is EmailChangeTarget {
  if (!target?.is_admin) throw adminNotFound();
  if (target.admin_role === 'super_admin' && target.id !== actorId) {
    throw new ForbiddenException({
      code: 'EMAIL_CHANGE_FORBIDDEN',
      message: 'Email Super Admin lain tidak bisa diubah.',
    });
  }
}

/** The code approved changing an address someone else has changed since. */
function stale(): ConflictException {
  return new ConflictException({
    code: 'EMAIL_CHANGE_STALE',
    message: 'Email admin sudah diubah. Mulai lagi.',
  });
}

function unchanged(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    message: 'Data admin tidak valid',
    errors: { email: 'Email baru sama dengan email sekarang' },
  });
}

@Injectable()
export class AdminEmailChangeService {
  constructor(
    private readonly prisma: EmailChangeClient,
    private readonly sender: EmailSender,
    private readonly hash: LoginCodeHasher,
    private readonly audit: AuditLogger = new AuditLogger(),
    private readonly now: () => Date = () => new Date(),
    private readonly code: () => string = generateLoginCode,
  ) {}

  /**
   * Emails the code that approves changing the target's login email to `newEmail`, to the Super
   * Admin's own current address: never to the new address, whose owner has proven nothing
   * (OWASP A07:2025). Only an HMAC bound to this actor, this target and this address is kept, so
   * the code can approve no other change (OWASP A04:2025).
   */
  async request(
    actorId: string,
    targetId: string,
    newEmail: string,
  ): Promise<{ changeId: string; validMinutes: number }> {
    const actor = (await this.prisma.users.findUnique({
      where: { id: actorId },
      select: { email: true },
    })) as { email: string } | null;
    if (!actor) throw unauthenticated();

    const target = (await this.prisma.users.findUnique({
      where: { id: targetId },
      select: TARGET_SELECT,
    })) as EmailChangeTarget | null;
    assertEmailChangeable(actorId, target);
    // Both are asked again by the database when the change is applied; refusing here spares a
    // code for a change that could never be made.
    if (target.email === newEmail) throw unchanged();
    if (
      await this.prisma.users.findUnique({
        where: { email: newEmail },
        select: { id: true },
      })
    ) {
      throw emailTaken();
    }

    const now = this.now();
    const code = this.code();
    const stored = await this.prisma.$transaction(async (tx) => {
      // One request at a time per Super Admin, so two at once cannot both take the last slot.
      await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${`email-change:${actorId}`}))`;
      await refuseOverHourlyLimit(
        tx.admin_email_changes,
        { actor_id: actorId },
        now,
      );
      // Only the newest code counts: asking again makes every older one useless.
      await tx.admin_email_changes.updateMany({
        where: { actor_id: actorId, used_at: null },
        data: { used_at: now },
      });
      return tx.admin_email_changes.create({
        data: {
          actor_id: actorId,
          target_id: targetId,
          old_email: target.email,
          new_email: newEmail,
          code_hash: this.hash(
            emailChangeSubject(actorId, targetId, newEmail),
            code,
          ),
          created_at: now,
          expires_at: addMinutes(now, CODE_LIFETIME_MINUTES),
        },
        select: { id: true },
      });
    });

    const whose =
      targetId === actorId ? 'akunmu sendiri' : adminLabelOf(target);
    try {
      await this.sender.send(
        emailChangeCodeEmail(actor.email, code, { whose, newEmail }),
      );
    } catch {
      // The email layer has logged the failure; a code nobody received must not stay live. It is
      // marked used, not deleted, so the request still counts toward five an hour, sent or not.
      await this.prisma.admin_email_changes.updateMany({
        where: { id: stored.id },
        data: { used_at: now },
      });
      throw new ServiceUnavailableException({
        code: 'CONFIRMATION_NOT_SENT',
        message: 'Kode gagal dikirim. Coba lagi.',
      });
    }
    return { changeId: stored.id, validMinutes: CODE_LIFETIME_MINUTES };
  }

  /**
   * Checks the code against the challenge it was sent for. Only a live challenge of this Super Admin
   * for this target counts; any other, or none, reads as expired, so the answer never tells whose
   * challenge an id is (OWASP A01, A07:2025).
   */
  async confirm(
    actorId: string,
    targetId: string,
    changeId: string,
    code: string,
  ): Promise<{ admin: AdminUserDto; signedOut: boolean }> {
    const row = (await this.prisma.admin_email_changes.findFirst({
      where: { id: changeId, actor_id: actorId, target_id: targetId },
      select: CHANGE_SELECT,
    })) as EmailChangeRow | null;
    const now = this.now();
    if (row === null || !isLive(row, now)) throw expired();

    // Every submission takes one of the five tries before its code is compared, in a statement of
    // its own that holds only while the code is live. It is committed at once, so a refusal later
    // on, which rolls the change back, cannot roll the try back with it (OWASP A07:2025).
    const taken = await this.prisma.$queryRaw<{ attempts: number }[]>`
      update admin_email_changes set attempts = attempts + 1
      where id = ${row.id}::uuid and used_at is null and expires_at > ${now}
        and attempts < ${MAX_CODE_ATTEMPTS}
      returning attempts`;
    if (taken.length !== 1) throw expired();

    // The hash is made again from the Super Admin of this session and the target and address the
    // row names, so the code approves only the change it was sent for (OWASP A04, A08:2025).
    const bound = emailChangeSubject(actorId, row.target_id, row.new_email);
    if (!sameToken(row.code_hash, this.hash(bound, code))) {
      const left = attemptsLeft(taken[0].attempts);
      if (left <= 0) throw expired();
      throw new UnprocessableEntityException({
        code: 'CONFIRMATION_WRONG',
        message: `Kode salah. Sisa ${left} percobaan.`,
        attemptsLeft: left,
      });
    }

    const updated = await this.applyEmailChange(actorId, row, now);
    await this.notifyOldAddress(actorId, row, now);
    // The changed account's sessions all ended above; when it is the Super Admin's own, that
    // includes the session that sent this, which the page must know to stop using it.
    return {
      admin: adminUserDto(updated, actorId),
      signedOut: row.target_id === actorId,
    };
  }

  /**
   * Claims the code and makes the change on one transaction: the email, its Log Aktivitas entry and
   * the end of every session started under the old address happen together or not at all, and
   * only after everything the request checked is checked again under the row locks (OWASP A01,
   * A06, A09:2025).
   */
  private async applyEmailChange(
    actorId: string,
    row: EmailChangeRow,
    now: Date,
  ): Promise<AdminUserRow> {
    return this.prisma
      .$transaction(async (tx) => {
        // Claimed first: of two submissions of the right code, both past the comparison, only one
        // can turn used_at from null, and the other finds the code taken and changes nothing.
        const claimed = await tx.admin_email_changes.updateMany({
          where: { id: row.id, used_at: null },
          data: { used_at: now },
        });
        if (claimed.count !== 1) throw expired();

        // The actor or the target may have changed while the code sat in an inbox, so the rows
        // as the locks find them decide.
        const supers = await lockSuperAdmins(tx, row.target_id);
        refuseUnlessStillSuperAdmin(actorId, supers);
        const target = (await tx.users.findUnique({
          where: { id: row.target_id },
          select: { ...ADMIN_USER_SELECT, is_admin: true },
        })) as (AdminUserRow & { is_admin: boolean }) | null;
        assertEmailChangeable(actorId, target);
        if (target.email !== row.old_email) throw stale();

        // Written before the update: the logger names the actor as the table has them when it
        // writes, and a nameless Super Admin changing their own email acted as the old address.
        await this.audit.recordBy(tx, actorId, {
          action: 'admin_changed',
          target: { id: target.id, label: adminLabelOf(target) },
          oldValues: { email: target.email },
          newValues: { email: row.new_email },
        });
        const changed = await tx.users.update({
          where: { id: row.target_id },
          data: { email: row.new_email },
          select: ADMIN_USER_SELECT,
        });
        await tx.app_sessions.deleteMany({ where: { userId: row.target_id } });
        return changed;
      })
      .catch((error: unknown) => {
        // The address was free at request time; another account took it before the code came
        // back. The unique index refused the update, and everything above was rolled back with it.
        if (isDuplicate(error)) throw emailTaken();
        throw error;
      });
  }

  /**
   * Tells the address the account signed in with until now that it changed, only once the change
   * is committed. The change is made by then, so nothing here may undo it or answer it as failed:
   * a failed send is logged by the email layer and goes no further (OWASP A09, A10:2025).
   */
  private async notifyOldAddress(
    actorId: string,
    row: EmailChangeRow,
    at: Date,
  ): Promise<void> {
    try {
      const by =
        row.target_id === actorId ? 'kamu sendiri' : await this.nameOf(actorId);
      await this.sender.send(emailChangedNotice(row.old_email, { by, at }));
    } catch {
      // Logged by LoggingEmailSenderDecorator; the change stays made.
    }
  }

  /** The Super Admin by name; one with no name by role, never by their own address. */
  private async nameOf(actorId: string): Promise<string> {
    const actor = (await this.prisma.users.findUnique({
      where: { id: actorId },
      select: { name: true },
    })) as { name: string | null } | null;
    return actor?.name ?? 'Super Admin';
  }
}
