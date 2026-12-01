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
import request from 'supertest';
import { as, signIn } from './sessions.js';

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
// The browser origin every request here comes from. Pinned as FRONTEND_URL below, as the email
// sign-in specs do: the same-origin check compares the two, and CI sets no FRONTEND_URL.
const ORIGIN = 'http://localhost:3000';

describe('Admin email change (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const outbox = new OutboxSender();

  async function cleanUp() {
    await prisma.creators.deleteMany({
      where: { users: { email: { startsWith: MARKER } } },
    });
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
    vi.stubEnv('FRONTEND_URL', ORIGIN);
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

  describe('over HTTP', () => {
    let superId: string;
    let superCookie: string;

    beforeAll(async () => {
      const actor = await makeUser('super', {
        admin_role: 'super_admin',
        name: 'Super Gunta',
      });
      superId = actor.id;
      superCookie = await signIn(app, { userId: actor.id, role: 'admin' });
    });

    beforeEach(async () => {
      outbox.down = false;
      outbox.sent.length = 0;
      // Five an hour is per Super Admin; each test starts with the hour free.
      await prisma.admin_email_changes.deleteMany({
        where: { actor_id: superId },
      });
    });

    /** The six digits of the last code sent to `to` with this subject. */
    function codeIn(to: string, subject = 'Kode konfirmasi ganti email Tofly') {
      const message = outbox.sent
        .filter((sent) => sent.to === to && sent.subject === subject)
        .at(-1);
      const code = /: (\d{6})/.exec(message?.text ?? '')?.[1];
      if (!code) throw new Error(`no code was sent to ${to}`);
      return code;
    }

    /** The six digits of the last sign-in code sent to `to`. */
    function signInCodeIn(to: string) {
      const message = outbox.sent
        .filter(
          (sent) =>
            sent.to === to && !sent.subject.startsWith('Kode konfirmasi'),
        )
        .at(-1);
      const code = /(\d{6})/.exec(message?.text ?? '')?.[1];
      if (!code) throw new Error(`no sign-in code was sent to ${to}`);
      return code;
    }

    function requestChange(cookie: string, targetId: string, to: string) {
      return as(app, cookie)
        .post(`/admin-users/${targetId}/email-change`)
        .send({ email: to });
    }

    function confirmChange(
      cookie: string,
      targetId: string,
      changeId: string,
      code: string,
    ) {
      return as(app, cookie)
        .post(`/admin-users/${targetId}/email-change/${changeId}/confirm`)
        .send({ code });
    }

    /** Asks for a change and answers its id and the code the Super Admin received. */
    async function asked(targetId: string, to: string) {
      const answer = await requestChange(superCookie, targetId, to).expect(200);
      return {
        changeId: answer.body.changeId as string,
        code: codeIn(email('super')),
      };
    }

    function signInRequest(address: string) {
      return request(app.getHttpServer())
        .post('/auth/email/request')
        .set('Origin', ORIGIN)
        .send({ email: address });
    }

    async function sessionsOf(userId: string) {
      return prisma.app_sessions.count({ where: { userId } });
    }

    async function emailOf(userId: string) {
      return (await prisma.users.findUniqueOrThrow({ where: { id: userId } }))
        .email;
    }

    async function latestChangeOf(actorId: string) {
      return prisma.admin_email_changes.findFirstOrThrow({
        where: { actor_id: actorId },
        orderBy: { created_at: 'desc' },
      });
    }

    function otherThan(code: string): string {
      return code === '000000' ? '111111' : '000000';
    }

    // OWASP A01:2025: only a Super Admin reaches either route, and never for another Super Admin.
    it('refuses nobody, an Admin, a creator, and a Super Admin aiming at another Super Admin', async () => {
      const target = await makeUser('access-target');
      const adminCookie = await signIn(app, {
        userId: target.id,
        role: 'admin',
      });
      const creatorUser = await prisma.users.create({
        data: { email: email('access-creator') },
      });
      const creator = await prisma.creators.create({
        data: { user_id: creatorUser.id, first_name: 'Kreator' },
      });
      const creatorCookie = await signIn(app, {
        userId: creatorUser.id,
        role: 'creator',
        creatorId: creator.id,
      });
      const otherSuper = await makeUser('access-other-super', {
        admin_role: 'super_admin',
      });
      const body = { email: email('access-new') };
      const path = `/admin-users/${target.id}/email-change`;
      const confirmPath = `${path}/00000000-0000-4000-8000-000000000000/confirm`;
      const nobody = () => request(app.getHttpServer());

      await nobody().post(path).set('Origin', ORIGIN).send(body).expect(401);
      await nobody()
        .post(confirmPath)
        .set('Origin', ORIGIN)
        .send({ code: '482193' })
        .expect(401);
      await as(app, adminCookie).post(path).send(body).expect(403);
      await as(app, adminCookie)
        .post(confirmPath)
        .send({ code: '482193' })
        .expect(403);
      await as(app, creatorCookie).post(path).send(body).expect(403);
      const refused = await requestChange(
        superCookie,
        otherSuper.id,
        email('access-new'),
      ).expect(403);

      expect(refused.body.code).toBe('EMAIL_CHANGE_FORBIDDEN');
      expect(outbox.sent).toHaveLength(0);
      expect(await emailOf(otherSuper.id)).toBe(email('access-other-super'));
    });

    it('changes a regular Admin email, ends their sessions, logs it and tells the old address', async () => {
      const target = await makeUser('happy', { name: 'Bimo' });
      await signIn(app, { userId: target.id, role: 'admin' });
      const { changeId, code } = await asked(target.id, email('happy-new'));

      const done = await confirmChange(
        superCookie,
        target.id,
        changeId,
        code,
      ).expect(200);

      expect(done.body).toMatchObject({
        admin: { id: target.id, email: email('happy-new') },
        signedOut: false,
      });
      // Only the usual sliding refresh of the session, never its removal.
      expect(String(done.headers['set-cookie'] ?? '')).not.toMatch(
        /__session=;/,
      );
      expect(await emailOf(target.id)).toBe(email('happy-new'));
      expect(await sessionsOf(target.id)).toBe(0);
      expect(await sessionsOf(superId)).toBeGreaterThan(0);
      const [entry] = await prisma.audit_logs.findMany({
        where: { target_id: target.id, action: 'admin_changed' },
      });
      expect(entry).toMatchObject({
        actor_user_id: superId,
        old_values: { email: email('happy') },
        new_values: { email: email('happy-new') },
      });
      expect(JSON.stringify(entry)).not.toContain(code);
      const notice = outbox.sent.find((sent) => sent.to === email('happy'));
      expect(notice?.text).toContain('oleh Super Gunta');
      expect(notice?.text).not.toContain(code);
      expect(notice?.text).not.toContain(email('happy-new'));
    });

    // OWASP A06:2025 (TOCTOU): both submissions pass the comparison; the claim lets one through.
    it('applies one code once when it is submitted twice at the same moment', async () => {
      const target = await makeUser('twice');
      const { changeId, code } = await asked(target.id, email('twice-new'));

      const answers = await Promise.all([
        confirmChange(superCookie, target.id, changeId, code),
        confirmChange(superCookie, target.id, changeId, code),
      ]);

      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 422]);
      expect(
        await prisma.audit_logs.count({
          where: { target_id: target.id, action: 'admin_changed' },
        }),
      ).toBe(1);
    });

    // OWASP A06:2025 (TOCTOU): the address was free for both requests; the unique index decides.
    it('gives one address to one Admin when two changes claim it at the same moment', async () => {
      // Two Super Admins: one asking twice would retire their own first code.
      const otherSuper = await makeUser('race-super', {
        admin_role: 'super_admin',
      });
      const otherCookie = await signIn(app, {
        userId: otherSuper.id,
        role: 'admin',
      });
      const first = await makeUser('race-a');
      const second = await makeUser('race-b');
      const a = await asked(first.id, email('race-new'));
      await requestChange(otherCookie, second.id, email('race-new')).expect(
        200,
      );
      const b = {
        changeId: (await latestChangeOf(otherSuper.id)).id,
        code: codeIn(email('race-super')),
      };

      const answers = await Promise.all([
        confirmChange(superCookie, first.id, a.changeId, a.code),
        confirmChange(otherCookie, second.id, b.changeId, b.code),
      ]);

      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 422]);
      const refused = answers.find((answer) => answer.status === 422)!;
      expect(refused.body.errors).toEqual({ email: 'Email sudah dipakai' });
      expect(
        await prisma.users.count({ where: { email: email('race-new') } }),
      ).toBe(1);
    });

    // OWASP A06:2025: the advisory lock makes six requests at once count as six, not five each.
    it('sends only five codes when six requests arrive at once', async () => {
      const actor = await makeUser('burst', { admin_role: 'super_admin' });
      const cookie = await signIn(app, { userId: actor.id, role: 'admin' });
      const target = await makeUser('burst-target');

      const answers = await Promise.all(
        Array.from({ length: 6 }, (_, n) =>
          requestChange(cookie, target.id, email(`burst-new-${n}`)),
        ),
      );

      expect(answers.map((answer) => answer.status).sort()).toEqual([
        200, 200, 200, 200, 200, 429,
      ]);
      expect(
        await prisma.admin_email_changes.count({
          where: { actor_id: actor.id },
        }),
      ).toBe(5);
    });

    // OWASP A07:2025: a try is committed before the change is attempted, so the rollback of a
    // refused change cannot give it back.
    it('keeps a wrong guess counted, and the try of a refused change, after the rollback', async () => {
      const target = await makeUser('tries');
      const { changeId, code } = await asked(target.id, email('tries-new'));

      await confirmChange(
        superCookie,
        target.id,
        changeId,
        otherThan(code),
      ).expect(422);
      // Promoted meanwhile, so the right code is refused inside the transaction, after its claim.
      await prisma.users.update({
        where: { id: target.id },
        data: { admin_role: 'super_admin' },
      });
      await confirmChange(superCookie, target.id, changeId, code).expect(403);

      const row = await prisma.admin_email_changes.findUniqueOrThrow({
        where: { id: changeId },
      });
      expect(row.attempts).toBe(2);
      expect(row.used_at).toBeNull();
      expect(await emailOf(target.id)).toBe(email('tries'));
    });

    // OWASP A08:2025 (dynamic linking): the code is bound to the stored change; editing the row
    // breaks the match even with the right code.
    it('refuses the right code once the stored new address was edited', async () => {
      const target = await makeUser('tamper');
      const { changeId, code } = await asked(target.id, email('tamper-new'));
      await prisma.admin_email_changes.update({
        where: { id: changeId },
        data: { new_email: email('tamper-attacker') },
      });

      const refused = await confirmChange(
        superCookie,
        target.id,
        changeId,
        code,
      ).expect(422);

      expect(refused.body.code).toBe('CONFIRMATION_WRONG');
      expect(await emailOf(target.id)).toBe(email('tamper'));
      expect(
        await prisma.users.count({
          where: { email: email('tamper-attacker') },
        }),
      ).toBe(0);
    });

    // OWASP A04:2025 (domain separation): one secret hashes all three codes; a hash made for a
    // confirmation or a sign-in, copied into a change, never accepts its own code there.
    it('refuses a confirmation code and a sign-in code, even with their hashes copied in', async () => {
      const target = await makeUser('domains');
      const { changeId } = await asked(target.id, email('domains-new'));

      await as(app, superCookie).post('/admin-users/confirmation').expect(200);
      const confirmCode = codeIn(email('super'), 'Kode konfirmasi Tofly');
      const confirmRow = await prisma.admin_confirmation_codes.findFirstOrThrow(
        {
          where: { user_id: superId },
          orderBy: { created_at: 'desc' },
        },
      );
      await prisma.admin_email_changes.update({
        where: { id: changeId },
        data: { code_hash: confirmRow.code_hash },
      });
      const viaConfirm = await confirmChange(
        superCookie,
        target.id,
        changeId,
        confirmCode,
      ).expect(422);
      expect(viaConfirm.body.code).toBe('CONFIRMATION_WRONG');

      await signInRequest(email('super')).expect(200);
      const signInCode = signInCodeIn(email('super'));
      const signInRow = await prisma.login_codes.findFirstOrThrow({
        where: { email: email('super') },
        orderBy: { created_at: 'desc' },
      });
      await prisma.admin_email_changes.update({
        where: { id: changeId },
        data: { code_hash: signInRow.code_hash },
      });
      const viaSignIn = await confirmChange(
        superCookie,
        target.id,
        changeId,
        signInCode,
      ).expect(422);
      expect(viaSignIn.body.code).toBe('CONFIRMATION_WRONG');
      expect(await emailOf(target.id)).toBe(email('domains'));
    });

    // OWASP A07:2025: the old address stops being a way in, and a code it already had dies too.
    it('refuses a sign-in code the old address got before the change', async () => {
      const target = await makeUser('old-address');
      await signInRequest(email('old-address')).expect(200);
      const earlyCode = signInCodeIn(email('old-address'));
      const { changeId, code } = await asked(
        target.id,
        email('old-address-new'),
      );
      await confirmChange(superCookie, target.id, changeId, code).expect(200);

      const refused = await request(app.getHttpServer())
        .post('/auth/email/verify')
        .set('Origin', ORIGIN)
        .send({ email: email('old-address'), code: earlyCode });

      expect(refused.status).not.toBe(200);
      expect(refused.headers['set-cookie']).toBeUndefined();
      expect(await sessionsOf(target.id)).toBe(0);
    });

    // OWASP A07:2025: a Super Admin who changed their own email is signed out by the same answer.
    it('signs a Super Admin out, cookie included, when they changed their own email', async () => {
      const self = await makeUser('self', { admin_role: 'super_admin' });
      const cookie = await signIn(app, { userId: self.id, role: 'admin' });
      await requestChange(cookie, self.id, email('self-new')).expect(200);
      const { id: changeId } = await latestChangeOf(self.id);

      const done = await confirmChange(
        cookie,
        self.id,
        changeId,
        codeIn(email('self')),
      ).expect(200);

      expect(done.body.signedOut).toBe(true);
      expect(String(done.headers['set-cookie'])).toMatch(/__session=;/);
      expect(await sessionsOf(self.id)).toBe(0);
      await as(app, cookie).get('/admin-users').expect(401);
    });

    // OWASP A10:2025: a change refused inside the transaction leaves nothing half done.
    it('leaves the email, the sessions, the log and the cookie as they were when a confirm is refused', async () => {
      const self = await makeUser('rollback', { admin_role: 'super_admin' });
      const cookie = await signIn(app, { userId: self.id, role: 'admin' });
      await requestChange(cookie, self.id, email('rollback-new')).expect(200);
      const { id: changeId } = await latestChangeOf(self.id);
      // Someone else takes the address after the request and before the code comes back.
      await makeUser('rollback-new');

      const refused = await confirmChange(
        cookie,
        self.id,
        changeId,
        codeIn(email('rollback')),
      ).expect(422);

      expect(String(refused.headers['set-cookie'] ?? '')).not.toMatch(
        /__session=;/,
      );
      expect(await emailOf(self.id)).toBe(email('rollback'));
      expect(await sessionsOf(self.id)).toBeGreaterThan(0);
      expect(
        await prisma.audit_logs.count({
          where: { target_id: self.id, action: 'admin_changed' },
        }),
      ).toBe(0);
      expect(
        outbox.sent.filter((sent) => sent.subject.startsWith('Email masuk')),
      ).toHaveLength(0);
      await as(app, cookie).get('/admin-users').expect(200);
    });

    // OWASP A10:2025: an unsent code is burned, so nobody can use what nobody received.
    it('burns a code that could not be sent and changes nothing', async () => {
      const target = await makeUser('down');
      outbox.down = true;

      await requestChange(superCookie, target.id, email('down-new')).expect(
        503,
      );

      const row = await prisma.admin_email_changes.findFirstOrThrow({
        where: { target_id: target.id },
      });
      expect(row.used_at).not.toBeNull();
      expect(await emailOf(target.id)).toBe(email('down'));
    });
  });
});
