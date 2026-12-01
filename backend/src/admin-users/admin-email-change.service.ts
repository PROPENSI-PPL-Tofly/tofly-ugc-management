// "Ganti Email" on Pengguna Admin (SCRUM-330): a Super Admin changes the login email of a regular
// Admin, or their own, after a code emailed to their own current address. The code is bound to
// that one change, so it is a dedicated challenge and not the 15-minute session confirmation that
// covers role changes and deactivations (PBI-23).

import {
  ForbiddenException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogger } from '../audit/audit-logger.js';
import { generateLoginCode } from '../auth/email/login-code-generator.js';
import type { LoginCodeHasher } from '../auth/email/login-code-hash.js';
import type { AdminRole } from '../auth/google/ports.js';
import type { EmailSender } from '../email/email-sender.js';
import { adminNotFound, emailTaken } from './admin-users.service.js';

/** What the rules need to know about the account whose email would change. */
export interface EmailChangeTarget {
  id: string;
  email: string;
  is_admin: boolean;
  admin_role: AdminRole | null;
}

export interface EmailChangeUsers {
  findUnique(args: object): Promise<unknown>;
}

export interface EmailChangeClient {
  users: EmailChangeUsers;
}

const TARGET_SELECT = {
  id: true,
  email: true,
  is_admin: true,
  admin_role: true,
} as const;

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

  /** Asks for the code that approves changing the target's login email to `newEmail`. */
  async request(
    actorId: string,
    targetId: string,
    newEmail: string,
  ): Promise<void> {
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
  }
}
