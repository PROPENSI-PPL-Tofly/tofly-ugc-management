import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditLogger } from '../audit/audit-logger.js';
import { AdminEmailChangeService } from './admin-email-change.service.js';
import { ADMIN_USER_SELECT } from './admin-users.service.js';
import { emailChangeSubject } from './confirmation-subjects.js';

// SCRUM-330: a Super Admin changes the login email of a regular Admin, or their own, after a code
// emailed to their own current address and bound to that one change. Never the email of another
// Super Admin: the code proves who asked, not that the other Super Admin agreed (OWASP A01:2025).

const NOW = new Date('2026-12-02T03:00:00.000Z');
const CODE = '482193';
const ACTOR = '0b5e3a52-8f4c-4b8e-9a37-2f0c1d6e7a11';
const ADMIN = '7c1d9e44-3a2b-4f6e-8d10-5b9a8c7e6f22';
const RESTING = '2a7b8c9d-1e2f-4a3b-8c4d-5e6f7a8b9c00';
const OTHER_SUPER = '9e8d7c6b-5a49-4382-a716-1f0e2d3c4b33';
const CREATOR = '5f4e3d2c-1b0a-4987-b654-3210fedcba98';
const NOBODY = '00000000-0000-4000-8000-000000000000';
const NEW_EMAIL = 'bimo.baru@tofly.id';

interface UserRow {
  id: string;
  name: string | null;
  email: string;
  is_admin: boolean;
  admin_role: 'admin' | 'super_admin' | null;
  is_active: boolean;
  last_signed_in_at: Date | null;
  created_at: Date;
}

function user(id: string, email: string, data: Partial<UserRow> = {}): UserRow {
  return {
    id,
    name: null,
    email,
    is_admin: true,
    admin_role: 'admin',
    is_active: true,
    last_signed_in_at: null,
    created_at: new Date('2026-11-01T00:00:00.000Z'),
    ...data,
  };
}

const USERS: UserRow[] = [
  user(ACTOR, 'gunta@tofly.id', { name: 'Gunta', admin_role: 'super_admin' }),
  user(ADMIN, 'bimo@tofly.id', { name: 'Bimo' }),
  user(RESTING, 'sari@tofly.id', { name: 'Sari', is_active: false }),
  user(OTHER_SUPER, 'rina@tofly.id', {
    name: 'Rina',
    admin_role: 'super_admin',
  }),
  user(CREATOR, 'kreator@tofly.id', { is_admin: false, admin_role: null }),
];

// A stand-in HMAC that, like the real one, does not carry the code in the clear. The real one,
// and what it binds, is proven in confirmation-subjects.spec.ts.
const hash = (subject: string, code: string) =>
  `h(${subject}|${[...code].reverse().join('')})`;

function setup({ users = USERS, hasher = vi.fn(hash) } = {}) {
  // Each test gets its own copy of the table, which an update really changes, so a read after it
  // sees the new email as the database would.
  const table = users.map((row) => ({ ...row }));
  const findUser = vi.fn(
    ({ where }: { where: { id?: string; email?: string } }) =>
      Promise.resolve(
        table.find((row) =>
          where.id === undefined
            ? row.email === where.email
            : row.id === where.id,
        ) ?? null,
      ),
  );
  const changes = {
    count: vi.fn().mockResolvedValue(0),
    create: vi.fn().mockResolvedValue({ id: 'change-1' }),
    findFirst: vi.fn().mockResolvedValue(null),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  // The account as the update leaves it: the stored row with the changed columns.
  const updateUser = vi.fn(
    ({ where, data }: { where: { id: string }; data: Partial<UserRow> }) => {
      const row = table.find((user) => user.id === where.id)!;
      Object.assign(row, data);
      return Promise.resolve({ ...row });
    },
  );
  const tx = {
    users: { findUnique: findUser, update: updateUser },
    admin_email_changes: changes,
    app_sessions: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
    audit_logs: { create: vi.fn().mockResolvedValue({}) },
    $executeRaw: vi.fn().mockResolvedValue(1),
    // The Super Admin row lock: every active Super Admin and the target, as the table has them.
    $queryRaw: vi.fn((_sql: unknown, id: string) =>
      Promise.resolve(
        table
          .map((row) => ({
            id: row.id,
            active_super: row.admin_role === 'super_admin' && row.is_active,
          }))
          .filter((row) => row.active_super || row.id === id),
      ),
    ),
  };
  const prisma = {
    users: { findUnique: findUser },
    admin_email_changes: changes,
    // A try taken on the code: the tries it now has, or no row when none could be taken.
    $queryRaw: vi.fn().mockResolvedValue([{ attempts: 1 }]),
    $transaction: vi.fn((work: (client: typeof tx) => Promise<unknown>) =>
      work(tx),
    ),
  };
  const sender = { send: vi.fn().mockResolvedValue(undefined) };
  const service = new AdminEmailChangeService(
    prisma as never,
    sender,
    hasher,
    new AuditLogger(),
    () => NOW,
    () => CODE,
  );
  return { prisma, tx, changes, sender, hasher, service };
}

async function refusal(promise: Promise<unknown>): Promise<HttpException> {
  return promise.then(
    () => {
      throw new Error('expected a refusal');
    },
    (error: HttpException) => error,
  );
}

describe('AdminEmailChangeService.request', () => {
  describe('who may have their email changed (OWASP A01:2025)', () => {
    it.each([
      ['a regular Admin', ADMIN],
      ['a deactivated regular Admin', RESTING],
      ['the Super Admin themselves', ACTOR],
    ])(
      'lets a Super Admin ask to change the email of %s',
      async (_, target) => {
        const { service } = setup();

        // Not refused: whatever the request answers, it is no HttpException.
        await expect(
          service.request(ACTOR, target, NEW_EMAIL),
        ).resolves.not.toBeInstanceOf(HttpException);
      },
    );

    it('refuses the email of another Super Admin, whose approval the code cannot prove', async () => {
      const { sender, service } = setup();

      const error = await refusal(
        service.request(ACTOR, OTHER_SUPER, NEW_EMAIL),
      );

      expect(error.getStatus()).toBe(403);
      expect(error.getResponse()).toEqual({
        code: 'EMAIL_CHANGE_FORBIDDEN',
        message: 'Email Super Admin lain tidak bisa diubah.',
      });
      expect(sender.send).not.toHaveBeenCalled();
    });

    it.each([
      ['a creator', CREATOR],
      ['an id that is no user', NOBODY],
    ])('answers no admin for %s', async (_, target) => {
      const { sender, service } = setup();

      const error = await refusal(service.request(ACTOR, target, NEW_EMAIL));

      expect(error.getStatus()).toBe(404);
      expect(error.getResponse()).toEqual({
        code: 'ADMIN_NOT_FOUND',
        message: 'Admin tidak ditemukan',
      });
      expect(sender.send).not.toHaveBeenCalled();
    });
  });
});

describe('AdminEmailChangeService.request, the new address (OWASP A06:2025)', () => {
  it('refuses the address the account already has, before a code is made', async () => {
    const { changes, sender, service } = setup();

    const error = await refusal(service.request(ACTOR, ADMIN, 'bimo@tofly.id'));

    expect(error.getStatus()).toBe(422);
    expect(error.getResponse()).toEqual({
      message: 'Data admin tidak valid',
      errors: { email: 'Email baru sama dengan email sekarang' },
    });
    expect(changes.create).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });

  // One address, one account: a Super Admin's, a creator's or a deactivated Admin's too.
  it.each([
    ['another Super Admin', 'rina@tofly.id'],
    ['a creator', 'kreator@tofly.id'],
    ['a deactivated Admin', 'sari@tofly.id'],
  ])('refuses the address of %s, before a code is made', async (_, taken) => {
    const { changes, sender, service } = setup();

    const error = await refusal(service.request(ACTOR, ADMIN, taken));

    expect(error.getStatus()).toBe(422);
    expect(error.getResponse()).toEqual({
      message: 'Data admin tidak valid',
      errors: { email: 'Email sudah dipakai' },
    });
    expect(changes.create).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });
});

describe('AdminEmailChangeService.request, the code (OWASP A04, A07:2025)', () => {
  const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

  it('stores only an HMAC bound to actor, target and new address, for ten minutes', async () => {
    const { changes, service } = setup();

    await expect(service.request(ACTOR, ADMIN, NEW_EMAIL)).resolves.toEqual({
      changeId: 'change-1',
      validMinutes: 10,
    });

    expect(changes.create).toHaveBeenCalledWith({
      data: {
        actor_id: ACTOR,
        target_id: ADMIN,
        old_email: 'bimo@tofly.id',
        new_email: NEW_EMAIL,
        code_hash: hash(emailChangeSubject(ACTOR, ADMIN, NEW_EMAIL), CODE),
        created_at: NOW,
        expires_at: minutes(10),
      },
      select: { id: true },
    });
    expect(JSON.stringify(changes.create.mock.calls)).not.toContain(CODE);
  });

  it('emails the code to the Super Admin current address, naming the change it approves', async () => {
    const { sender, service } = setup();

    await service.request(ACTOR, ADMIN, NEW_EMAIL);

    expect(sender.send).toHaveBeenCalledTimes(1);
    const [message] = sender.send.mock.calls[0];
    expect(message).toMatchObject({
      to: 'gunta@tofly.id',
      senderName: 'Tofly',
      subject: 'Kode konfirmasi ganti email Tofly',
    });
    expect(message.text).toContain(CODE);
    expect(message.text).toContain('Bimo');
    expect(message.text).toContain(NEW_EMAIL);
    expect(message.text).toContain('10 menit');
  });

  it('never sends the code to the new address, nor to the account being changed', async () => {
    const { sender, service } = setup();

    await service.request(ACTOR, ADMIN, NEW_EMAIL);

    // The code proves who asked, so only the asker gets it: never the new address, whose owner
    // has proven nothing, and never the account being changed.
    const recipients = sender.send.mock.calls.map(([message]) => message.to);
    expect(recipients).toEqual(['gunta@tofly.id']);
    expect(recipients).not.toContain(NEW_EMAIL);
    expect(recipients).not.toContain('bimo@tofly.id');
  });

  it('sends the code for a change of their own email to their current address', async () => {
    const { sender, service } = setup();

    await service.request(ACTOR, ACTOR, 'gunta.baru@tofly.id');

    expect(sender.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'gunta@tofly.id' }),
    );
  });

  it('answers unauthenticated when the Super Admin account is gone', async () => {
    const { sender, service } = setup({
      users: USERS.filter((row) => row.id !== ACTOR),
    });

    const error = await refusal(service.request(ACTOR, ADMIN, NEW_EMAIL));

    expect(error.getStatus()).toBe(401);
    expect(sender.send).not.toHaveBeenCalled();
  });
});

describe('AdminEmailChangeService.request, five an hour (OWASP A06:2025)', () => {
  const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

  it('refuses a sixth request within the hour, saying how long to wait', async () => {
    const { changes, sender, service } = setup();
    changes.count.mockResolvedValue(5);
    changes.findFirst.mockResolvedValue({ created_at: minutes(-20) });

    const error = await refusal(service.request(ACTOR, ADMIN, NEW_EMAIL));

    expect(error.getStatus()).toBe(429);
    expect(error.getResponse()).toEqual({
      code: 'CONFIRMATION_LIMITED',
      message: 'Terlalu banyak permintaan. Coba lagi dalam 40 menit.',
      retryAfterMinutes: 40,
    });
    expect(changes.count).toHaveBeenCalledWith({
      where: { actor_id: ACTOR, created_at: { gt: minutes(-60) } },
    });
    expect(changes.create).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('lets the fifth through', async () => {
    const { changes, service } = setup();
    changes.count.mockResolvedValue(4);

    await service.request(ACTOR, ADMIN, NEW_EMAIL);

    expect(changes.create).toHaveBeenCalledTimes(1);
  });

  it('counts and stores under a lock per Super Admin, so two at once cannot both take the last', async () => {
    const { tx, changes, service } = setup();

    await service.request(ACTOR, ADMIN, NEW_EMAIL);

    const [strings, key] = tx.$executeRaw.mock.calls[0] as [string[], string];
    expect(strings.join('?')).toContain('pg_advisory_xact_lock');
    expect(key).toBe(`email-change:${ACTOR}`);
    const locked = tx.$executeRaw.mock.invocationCallOrder[0];
    expect(locked).toBeLessThan(changes.count.mock.invocationCallOrder[0]);
    expect(locked).toBeLessThan(changes.create.mock.invocationCallOrder[0]);
  });
});

describe('AdminEmailChangeService.request, only the newest code (OWASP A06:2025)', () => {
  it('retires every older code of the same Super Admin before storing the new one', async () => {
    const { changes, service } = setup();

    await service.request(ACTOR, ADMIN, NEW_EMAIL);

    expect(changes.updateMany).toHaveBeenCalledWith({
      where: { actor_id: ACTOR, used_at: null },
      data: { used_at: NOW },
    });
    expect(changes.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      changes.create.mock.invocationCallOrder[0],
    );
  });

  it('retires nothing when the request is refused', async () => {
    const { changes, service } = setup();
    changes.count.mockResolvedValue(5);
    changes.findFirst.mockResolvedValue({ created_at: NOW });

    await refusal(service.request(ACTOR, ADMIN, NEW_EMAIL));

    expect(changes.updateMany).not.toHaveBeenCalled();
  });
});

describe('AdminEmailChangeService.request, a code that could not be sent (OWASP A10:2025)', () => {
  it('burns the code nobody received and answers 503, changing nothing', async () => {
    const { prisma, changes, sender, service } = setup();
    sender.send.mockRejectedValue(new Error('smtp down'));

    const error = await refusal(service.request(ACTOR, ADMIN, NEW_EMAIL));

    expect(error.getStatus()).toBe(503);
    expect(error.getResponse()).toEqual({
      code: 'CONFIRMATION_NOT_SENT',
      message: 'Kode gagal dikirim. Coba lagi.',
    });
    // Marked used, not deleted, so an unsent code still counts toward five an hour.
    expect(changes.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'change-1' },
      data: { used_at: NOW },
    });
    expect(Object.keys(prisma.users)).toEqual(['findUnique']);
  });
});

describe('AdminEmailChangeService as the app builds it', () => {
  // The app passes only the database, the sender and the hasher: the real clock, the login code
  // generator and its own AuditLogger fill the rest.
  it('dates a code from the real clock and makes six random digits by default', async () => {
    const { prisma, changes, sender } = setup();
    const service = new AdminEmailChangeService(prisma as never, sender, hash);
    const before = Date.now();

    await service.request(ACTOR, ADMIN, NEW_EMAIL);

    const [{ data }] = changes.create.mock.calls[0] as [
      { data: { expires_at: Date } },
    ];
    expect(data.expires_at.getTime()).toBeGreaterThanOrEqual(
      before + 10 * 60_000,
    );
    expect(data.expires_at.getTime()).toBeLessThanOrEqual(
      Date.now() + 10 * 60_000,
    );
    expect(sender.send.mock.calls[0][0].text).toMatch(/: \d{6}\n/);
  });
});

/** n minutes from NOW. */
function later(n: number): Date {
  return new Date(NOW.getTime() + n * 60_000);
}

/** A stored challenge of ACTOR to change ADMIN's email to NEW_EMAIL, answered by CODE. */
function liveChange(data: object = {}) {
  return {
    id: 'change-1',
    actor_id: ACTOR,
    target_id: ADMIN,
    old_email: 'bimo@tofly.id',
    new_email: NEW_EMAIL,
    code_hash: hash(emailChangeSubject(ACTOR, ADMIN, NEW_EMAIL), CODE),
    expires_at: later(10),
    attempts: 0,
    used_at: null,
    ...data,
  };
}

const EXPIRED = {
  code: 'CONFIRMATION_EXPIRED',
  message: 'Kode sudah kedaluwarsa. Kirim ulang kode.',
};

describe('AdminEmailChangeService.confirm, which challenge (OWASP A01, A07:2025)', () => {
  it('looks the challenge up by its id, this Super Admin and this target together', async () => {
    const { changes, service } = setup();

    await refusal(service.confirm(ACTOR, ADMIN, 'change-1', CODE));

    expect(changes.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'change-1', actor_id: ACTOR, target_id: ADMIN },
      }),
    );
  });

  it.each([
    ['of another Super Admin or another target', null],
    ['past its ten minutes', liveChange({ expires_at: NOW })],
    ['already used', liveChange({ used_at: later(-1) })],
    ['retired by a newer request', liveChange({ used_at: later(-3) })],
    ['out of tries', liveChange({ attempts: 5 })],
  ])('treats a challenge %s as expired', async (_, row) => {
    const { prisma, changes, service } = setup();
    changes.findFirst.mockResolvedValue(row);

    const error = await refusal(
      service.confirm(ACTOR, ADMIN, 'change-1', CODE),
    );

    expect(error.getStatus()).toBe(422);
    expect(error.getResponse()).toEqual(EXPIRED);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('AdminEmailChangeService.confirm, the tries (OWASP A07:2025)', () => {
  it('takes one try in its own statement before the code is compared', async () => {
    const { prisma, changes, hasher, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());

    await refusal(service.confirm(ACTOR, ADMIN, 'change-1', '000000'));

    const [strings, ...values] = prisma.$queryRaw.mock.calls[0] as [
      string[],
      ...unknown[],
    ];
    const sql = strings.join('?');
    expect(sql).toContain('set attempts = attempts + 1');
    expect(sql).toContain('used_at is null');
    expect(sql).toContain('returning attempts');
    expect(values).toEqual(['change-1', NOW, 5]);
    // Taken before comparing, and outside any transaction a refusal could roll back.
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      hasher.mock.invocationCallOrder.at(-1)!,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a wrong code, saying how many tries are left', async () => {
    const { prisma, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());
    prisma.$queryRaw.mockResolvedValue([{ attempts: 2 }]);

    const error = await refusal(
      service.confirm(ACTOR, ADMIN, 'change-1', '000000'),
    );

    expect(error.getStatus()).toBe(422);
    expect(error.getResponse()).toEqual({
      code: 'CONFIRMATION_WRONG',
      message: 'Kode salah. Sisa 3 percobaan.',
      attemptsLeft: 3,
    });
  });

  it('ends the challenge at the fifth wrong code', async () => {
    const { prisma, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange({ attempts: 4 }));
    prisma.$queryRaw.mockResolvedValue([{ attempts: 5 }]);

    const error = await refusal(
      service.confirm(ACTOR, ADMIN, 'change-1', '000000'),
    );

    expect(error.getResponse()).toEqual(EXPIRED);
  });

  it('compares nothing when another submission took the last try first', async () => {
    const { prisma, changes, hasher, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange({ attempts: 4 }));
    prisma.$queryRaw.mockResolvedValue([]);

    const error = await refusal(
      service.confirm(ACTOR, ADMIN, 'change-1', CODE),
    );

    expect(error.getResponse()).toEqual(EXPIRED);
    expect(hasher).not.toHaveBeenCalled();
  });
});

describe('AdminEmailChangeService.confirm, the right code (OWASP A06, A07, A08:2025)', () => {
  it('changes the email and ends every session of that account, in one transaction', async () => {
    const { prisma, tx, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());

    const answer = await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.users.update).toHaveBeenCalledWith({
      where: { id: ADMIN },
      data: { email: NEW_EMAIL },
      select: ADMIN_USER_SELECT,
    });
    // A session started under the old address must not outlive it.
    expect(tx.app_sessions.deleteMany).toHaveBeenCalledWith({
      where: { userId: ADMIN },
    });
    expect(answer.admin).toMatchObject({
      id: ADMIN,
      email: NEW_EMAIL,
      isSelf: false,
    });
  });

  it('ends their own sessions when the Super Admin changed their own email', async () => {
    const { tx, changes, service } = setup();
    changes.findFirst.mockResolvedValue(
      liveChange({
        target_id: ACTOR,
        old_email: 'gunta@tofly.id',
        new_email: 'gunta.baru@tofly.id',
        code_hash: hash(
          emailChangeSubject(ACTOR, ACTOR, 'gunta.baru@tofly.id'),
          CODE,
        ),
      }),
    );

    const answer = await service.confirm(ACTOR, ACTOR, 'change-1', CODE);

    expect(tx.app_sessions.deleteMany).toHaveBeenCalledWith({
      where: { userId: ACTOR },
    });
    expect(answer.admin).toMatchObject({
      email: 'gunta.baru@tofly.id',
      isSelf: true,
    });
  });

  // The row is data anyone with database access could edit; the code was bound to the change
  // when it was made, so an edited row no longer matches it.
  it.each([
    [
      'an address edited after the request',
      { new_email: 'penyusup@luar.test' },
    ],
    ['a target edited after the request', { target_id: RESTING }],
  ])('refuses the right code for %s', async (_, edit) => {
    const { tx, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange(edit));

    const error = await refusal(
      service.confirm(ACTOR, ADMIN, 'change-1', CODE),
    );

    expect((error.getResponse() as { code: string }).code).toBe(
      'CONFIRMATION_WRONG',
    );
    expect(tx.users.update).not.toHaveBeenCalled();
    expect(tx.app_sessions.deleteMany).not.toHaveBeenCalled();
  });
});

describe('AdminEmailChangeService.confirm, Log Aktivitas (OWASP A09:2025)', () => {
  it('records admin_changed with the old and new email, on the same transaction as the change', async () => {
    const { tx, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());

    await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    expect(tx.audit_logs.create).toHaveBeenCalledTimes(1);
    expect(tx.audit_logs.create.mock.calls[0][0].data).toMatchObject({
      actor_user_id: ACTOR,
      actor_name: 'Gunta',
      actor_role: 'super_admin',
      category: 'akses_admin',
      action: 'admin_changed',
      target_type: 'admin',
      target_id: ADMIN,
      target_label: 'Bimo',
      old_values: { email: 'bimo@tofly.id' },
      new_values: { email: NEW_EMAIL },
    });
  });

  it('never writes the code or its hash into the log', async () => {
    const { tx, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());

    await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    expect(tx.audit_logs.create).toHaveBeenCalledTimes(1);
    const written = JSON.stringify(tx.audit_logs.create.mock.calls);
    expect(written).not.toContain(CODE);
    expect(written).not.toContain(liveChange().code_hash);
  });

  // AuditLogger names the actor as the users table has them when the entry is written. Written
  // after the update, a Super Admin with no name who changed their own email would be logged as
  // the new address, which did not exist when they acted.
  it('names a nameless Super Admin who changed their own email by the address they acted with', async () => {
    const nameless = USERS.map((row) =>
      row.id === ACTOR ? { ...row, name: null } : row,
    );
    const { tx, changes, service } = setup({ users: nameless });
    changes.findFirst.mockResolvedValue(
      liveChange({
        target_id: ACTOR,
        old_email: 'gunta@tofly.id',
        new_email: 'gunta.baru@tofly.id',
        code_hash: hash(
          emailChangeSubject(ACTOR, ACTOR, 'gunta.baru@tofly.id'),
          CODE,
        ),
      }),
    );

    await service.confirm(ACTOR, ACTOR, 'change-1', CODE);

    expect(tx.audit_logs.create.mock.calls[0][0].data).toMatchObject({
      actor_name: 'gunta@tofly.id',
      target_label: 'gunta@tofly.id',
      old_values: { email: 'gunta@tofly.id' },
      new_values: { email: 'gunta.baru@tofly.id' },
    });
    expect(tx.audit_logs.create.mock.invocationCallOrder[0]).toBeLessThan(
      tx.users.update.mock.invocationCallOrder[0],
    );
  });
});

describe('AdminEmailChangeService.confirm, one use (OWASP A06:2025)', () => {
  it('claims the code first in the transaction, so only one submission goes on', async () => {
    const { tx, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());

    await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    expect(changes.updateMany).toHaveBeenCalledWith({
      where: { id: 'change-1', used_at: null },
      data: { used_at: NOW },
    });
    expect(changes.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.audit_logs.create.mock.invocationCallOrder[0],
    );
  });

  // Two submissions of the right code both pass the comparison; the claim is a write only one of
  // them can win, so the other finds the code taken and changes nothing.
  it('changes nothing when another submission claimed the code first', async () => {
    const { tx, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());
    changes.updateMany.mockResolvedValue({ count: 0 });

    const error = await refusal(
      service.confirm(ACTOR, ADMIN, 'change-1', CODE),
    );

    expect(error.getResponse()).toEqual(EXPIRED);
    expect(tx.users.update).not.toHaveBeenCalled();
    expect(tx.audit_logs.create).not.toHaveBeenCalled();
    expect(tx.app_sessions.deleteMany).not.toHaveBeenCalled();
  });
});

describe('AdminEmailChangeService.confirm, asked again under the locks (OWASP A01, A06:2025)', () => {
  /** USERS with one account changed since the code was requested. */
  const since = (id: string, change: Partial<UserRow>) =>
    USERS.map((row) => (row.id === id ? { ...row, ...change } : row));

  it('locks the Super Admins and the target before reading anything it decides on', async () => {
    const { tx, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());

    await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    const [strings, id] = tx.$queryRaw.mock.calls[0] as [string[], string];
    expect(strings.join('?')).toContain('for update');
    expect(id).toBe(ADMIN);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.audit_logs.create.mock.invocationCallOrder[0],
    );
  });

  it.each([
    ['demoted to Admin', { admin_role: 'admin' as const }],
    ['deactivated', { is_active: false }],
  ])(
    'refuses a Super Admin %s since asking for the code',
    async (_, change) => {
      const { tx, changes, service } = setup({ users: since(ACTOR, change) });
      changes.findFirst.mockResolvedValue(liveChange());

      const error = await refusal(
        service.confirm(ACTOR, ADMIN, 'change-1', CODE),
      );

      expect(error.getStatus()).toBe(403);
      expect(error.getResponse()).toEqual({
        code: 'FORBIDDEN',
        message: 'Halaman ini hanya untuk Super Admin',
      });
      expect(tx.users.update).not.toHaveBeenCalled();
      expect(tx.audit_logs.create).not.toHaveBeenCalled();
      expect(tx.app_sessions.deleteMany).not.toHaveBeenCalled();
    },
  );

  it('refuses a target made Super Admin since the code was requested', async () => {
    const { tx, changes, service } = setup({
      users: since(ADMIN, { admin_role: 'super_admin' }),
    });
    changes.findFirst.mockResolvedValue(liveChange());

    const error = await refusal(
      service.confirm(ACTOR, ADMIN, 'change-1', CODE),
    );

    expect(error.getStatus()).toBe(403);
    expect(error.getResponse()).toEqual({
      code: 'EMAIL_CHANGE_FORBIDDEN',
      message: 'Email Super Admin lain tidak bisa diubah.',
    });
    expect(tx.users.update).not.toHaveBeenCalled();
  });

  // The code approved changing this address; once someone else has moved it, the change the
  // Super Admin read in the code email is no longer the one that would be made.
  it('refuses when the email moved since the code was requested', async () => {
    const { tx, changes, service } = setup({
      users: since(ADMIN, { email: 'bimo.lain@tofly.id' }),
    });
    changes.findFirst.mockResolvedValue(liveChange());

    const error = await refusal(
      service.confirm(ACTOR, ADMIN, 'change-1', CODE),
    );

    expect(error.getStatus()).toBe(409);
    expect(error.getResponse()).toEqual({
      code: 'EMAIL_CHANGE_STALE',
      message: 'Email admin sudah diubah. Mulai lagi.',
    });
    expect(tx.users.update).not.toHaveBeenCalled();
    expect(tx.audit_logs.create).not.toHaveBeenCalled();
  });
});

describe('AdminEmailChangeService.confirm, an address taken meanwhile (OWASP A10:2025)', () => {
  // The address was free when the code was requested; another account may have taken it before
  // the code came back. The unique index refuses the update, and the whole transaction with it.
  it('answers 422 "Email sudah dipakai" when the address was taken before confirming', async () => {
    const { tx, changes, sender, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());
    tx.users.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const error = await refusal(
      service.confirm(ACTOR, ADMIN, 'change-1', CODE),
    );

    expect(error.getStatus()).toBe(422);
    expect(error.getResponse()).toEqual({
      message: 'Data admin tidak valid',
      errors: { email: 'Email sudah dipakai' },
    });
    expect(tx.app_sessions.deleteMany).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('passes any other database failure on as it is', async () => {
    const { tx, changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());
    const down = new Error('connection lost');
    tx.users.update.mockRejectedValue(down);

    await expect(service.confirm(ACTOR, ADMIN, 'change-1', CODE)).rejects.toBe(
      down,
    );
  });
});

describe('AdminEmailChangeService.confirm, the notice to the old address (OWASP A09, A10:2025)', () => {
  it('tells the old address, after the change is committed, who changed it and when', async () => {
    const { tx, changes, sender, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());

    await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    expect(sender.send).toHaveBeenCalledTimes(1);
    const [notice] = sender.send.mock.calls[0];
    expect(notice).toMatchObject({
      to: 'bimo@tofly.id',
      senderName: 'Tofly',
      subject: 'Email masuk Tofly kamu sudah diganti',
    });
    expect(notice.text).toContain('oleh Gunta');
    // 03:00 UTC is 10.00 in Jakarta.
    expect(notice.text).toContain('2 Desember 2026 pukul 10.00 WIB');
    expect(notice.text).toContain('segera hubungi tim Tofly');
    expect(sender.send.mock.invocationCallOrder[0]).toBeGreaterThan(
      tx.app_sessions.deleteMany.mock.invocationCallOrder[0],
    );
  });

  // The old address may no longer belong to the person, so the notice says that something
  // changed and nothing that would help anyone take the account.
  it('never carries the code, its hash or the new address', async () => {
    const { changes, sender, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());

    await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    expect(sender.send).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(sender.send.mock.calls);
    expect(sent).not.toContain(CODE);
    expect(sent).not.toContain(liveChange().code_hash);
    expect(sent).not.toContain(NEW_EMAIL);
  });

  it('names a Super Admin with no name only by role, never by their address', async () => {
    const nameless = USERS.map((row) =>
      row.id === ACTOR ? { ...row, name: null } : row,
    );
    const { changes, sender, service } = setup({ users: nameless });
    changes.findFirst.mockResolvedValue(liveChange());

    await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    const [notice] = sender.send.mock.calls[0];
    expect(notice.text).toContain('oleh Super Admin');
    expect(notice.text).not.toContain('gunta@tofly.id');
  });

  it('tells a Super Admin who changed their own email that they did it themselves', async () => {
    const { changes, sender, service } = setup();
    changes.findFirst.mockResolvedValue(
      liveChange({
        target_id: ACTOR,
        old_email: 'gunta@tofly.id',
        new_email: 'gunta.baru@tofly.id',
        code_hash: hash(
          emailChangeSubject(ACTOR, ACTOR, 'gunta.baru@tofly.id'),
          CODE,
        ),
      }),
    );

    await service.confirm(ACTOR, ACTOR, 'change-1', CODE);

    const [notice] = sender.send.mock.calls[0];
    expect(notice.to).toBe('gunta@tofly.id');
    expect(notice.text).toContain('oleh kamu sendiri');
  });

  it('sends nothing when the change is refused', async () => {
    const { changes, sender, service } = setup({
      users: USERS.map((row) =>
        row.id === ADMIN ? { ...row, email: 'bimo.lain@tofly.id' } : row,
      ),
    });
    changes.findFirst.mockResolvedValue(liveChange());

    await refusal(service.confirm(ACTOR, ADMIN, 'change-1', CODE));

    expect(sender.send).not.toHaveBeenCalled();
  });

  // The email layer logs a failed send; the change is already committed, so it stays made and is
  // answered as made.
  it('keeps the change made, and answers it as made, when the notice cannot be sent', async () => {
    const { tx, changes, sender, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());
    sender.send.mockRejectedValue(new Error('smtp down'));

    const answer = await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    expect(answer.admin.email).toBe(NEW_EMAIL);
    expect(tx.users.update).toHaveBeenCalledTimes(1);
  });
});

describe('AdminEmailChangeService.confirm, who is signed out (OWASP A07:2025)', () => {
  it('answers signedOut false when the email of a regular Admin changed', async () => {
    const { changes, service } = setup();
    changes.findFirst.mockResolvedValue(liveChange());

    const answer = await service.confirm(ACTOR, ADMIN, 'change-1', CODE);

    expect(answer.signedOut).toBe(false);
  });

  // Their own sessions, this one included, ended with the change, so the page must go to the
  // sign-in page instead of asking for anything more with a session that is gone.
  it('answers signedOut true when the Super Admin changed their own email', async () => {
    const { changes, service } = setup();
    changes.findFirst.mockResolvedValue(
      liveChange({
        target_id: ACTOR,
        old_email: 'gunta@tofly.id',
        new_email: 'gunta.baru@tofly.id',
        code_hash: hash(
          emailChangeSubject(ACTOR, ACTOR, 'gunta.baru@tofly.id'),
          CODE,
        ),
      }),
    );

    const answer = await service.confirm(ACTOR, ACTOR, 'change-1', CODE);

    expect(answer.signedOut).toBe(true);
  });
});
