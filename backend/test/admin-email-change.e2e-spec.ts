import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { AppModule } from '../src/app.module.js';
import {
  EMAIL_SENDER,
  type EmailMessage,
  type EmailSender,
} from '../src/email/email-sender.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// SCRUM-330 against the real schema: a Super Admin changes the login email of a regular Admin or
// their own, after a code emailed to their own current address and bound to that one change. The
// database is real so transactions, constraints and locks are the real ones; only the outgoing
// email is faked.

/** Keeps what the app sends instead of sending it. */
class OutboxSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  /** While true, every send fails, as when the mail server is down. */
  down = false;

  send(message: EmailMessage): Promise<void> {
    if (this.down) return Promise.reject(new Error('smtp down'));
    this.sent.push(message);
    return Promise.resolve();
  }
}

const MARKER = 'e2e-email-change';
const email = (name: string) => `${MARKER}-${name}@example.com`;
const HASH = 'a'.repeat(64);

describe('Admin email change (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const outbox = new OutboxSender();

  async function cleanUp() {
    await prisma.users.deleteMany({ where: { email: { startsWith: MARKER } } });
  }

  async function makeUser(name: string, data: object = {}) {
    return prisma.users.create({
      data: {
        email: email(name),
        is_admin: true,
        admin_role: 'admin',
        ...data,
      },
    });
  }

  beforeAll(async () => {
    vi.stubEnv('DEV_AUTH_ENABLED', '');
    vi.stubEnv('SUPER_ADMIN_EMAIL', '');
    vi.stubEnv(
      'LOGIN_CODE_SECRET',
      'e2e-login-code-secret-of-at-least-32-chars',
    );
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EMAIL_SENDER)
      .useValue(outbox)
      .compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    await cleanUp();
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
    vi.unstubAllEnvs();
  });

  // OWASP A04:2025: only an HMAC is kept, never the code, and a code dies at five wrong tries.
  describe('the admin_email_changes table', () => {
    let actorId: string;
    let targetId: string;

    beforeAll(async () => {
      actorId = (await makeUser('table-actor', { admin_role: 'super_admin' }))
        .id;
      targetId = (await makeUser('table-target')).id;
    });

    /** Stores one challenge row, with any column replaced. */
    function insert(change: Record<string, unknown> = {}) {
      const row = {
        actor_id: actorId,
        target_id: targetId,
        old_email: email('table-target'),
        new_email: email('table-new'),
        code_hash: HASH,
        attempts: 0,
        expires_in: '10 minutes',
        ...change,
      };
      return prisma.$executeRaw`
        insert into admin_email_changes
          (actor_id, target_id, old_email, new_email, code_hash, attempts, expires_at)
        values (${row.actor_id}::uuid, ${row.target_id}::uuid, ${row.old_email},
                ${row.new_email}, ${row.code_hash}, ${row.attempts},
                now() + ${row.expires_in}::interval)`;
    }

    it('keeps a challenge holding a 64-hex hash', async () => {
      await expect(insert()).resolves.toBe(1);
    });

    // Each names the rule that refuses it, so a missing table cannot pass for a kept rule.
    const CHECK = /violates check constraint/;
    it.each([
      ['a hash that is not 64 hex characters', { code_hash: '482193' }, CHECK],
      ['more than five tries', { attempts: 6 }, CHECK],
      ['fewer than no tries', { attempts: -1 }, CHECK],
      ['an expiry before it was made', { expires_in: '-1 minute' }, CHECK],
      [
        'a new address equal to the old, in any case',
        { new_email: email('TABLE-TARGET') },
        CHECK,
      ],
      [
        'an actor who is no user',
        { actor_id: '00000000-0000-4000-8000-000000000000' },
        /violates foreign key constraint/,
      ],
    ])('refuses %s', async (_label, change, rule) => {
      await expect(insert(change)).rejects.toThrow(rule);
    });

    it('goes with the account it changes', async () => {
      const gone = await makeUser('table-gone');
      await insert({ target_id: gone.id });

      await prisma.users.delete({ where: { id: gone.id } });

      const [{ left }] = await prisma.$queryRaw<{ left: bigint }[]>`
        select count(*) as left from admin_email_changes
        where target_id = ${gone.id}::uuid`;
      expect(Number(left)).toBe(0);
    });
  });
});
