import {
  ForbiddenException,
  HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AdminUsersService } from './admin-users.service.js';

// SCRUM-246 (PBI-23): the "Pengguna Admin" list and its add, rename and reactivate actions, each
// recorded in "Log Aktivitas" on its own transaction (OWASP A09:2025).

const ACTOR = 'user-super';
const CREATED = new Date('2026-11-01T03:00:00.000Z');
const SIGNED_IN = new Date('2026-11-20T09:30:00.000Z');

const ROW = {
  id: 'user-sinta',
  name: 'Sinta Dewi',
  email: 'sinta@tofly.id',
  is_admin: true,
  admin_role: 'admin' as const,
  is_active: true,
  last_signed_in_at: SIGNED_IN,
  created_at: CREATED,
};

const DTO = {
  id: 'user-sinta',
  name: 'Sinta Dewi',
  email: 'sinta@tofly.id',
  role: 'admin',
  status: 'active',
  lastSignedInAt: '2026-11-20T09:30:00.000Z',
  createdAt: '2026-11-01T03:00:00.000Z',
  isSelf: false,
};

const ACTOR_ROW = { name: 'Gunta', email: 'gunta@tofly.id', admin_role: 'super_admin' };

function setup() {
  const users = {
    findMany: vi.fn().mockResolvedValue([ROW]),
    count: vi.fn().mockResolvedValue(1),
    groupBy: vi.fn().mockResolvedValue([{ is_active: true, _count: { _all: 1 } }]),
    findUnique: vi.fn(),
    create: vi.fn().mockResolvedValue(ROW),
    update: vi.fn(),
  };
  // The actor is read through users.findUnique as well; answer it apart from the target.
  users.findUnique.mockImplementation(
    (args: { where: { id?: string; email?: string } }) =>
      Promise.resolve(args.where.id === ACTOR ? ACTOR_ROW : null),
  );
  const tx = {
    users,
    audit_logs: { create: vi.fn().mockResolvedValue({}) },
    app_sessions: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const prisma = {
    users,
    $transaction: vi.fn((work: (client: typeof tx) => Promise<unknown>) => work(tx)),
  };
  const service = new AdminUsersService(prisma as never);
  return { prisma, tx, users, service };
}

/** The target row the transaction reads, alongside the actor. */
function targetIs(users: ReturnType<typeof setup>['users'], row: unknown) {
  users.findUnique.mockImplementation(
    (args: { where: { id?: string; email?: string } }) =>
      Promise.resolve(args.where.id === ACTOR ? ACTOR_ROW : row),
  );
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a refusal');
    },
    (error: unknown) => error,
  );
}

describe('AdminUsersService.list', () => {
  it('answers one page of Admins, active first, then by name, then by email', async () => {
    const { users, service } = setup();
    users.groupBy.mockResolvedValue([
      { is_active: true, _count: { _all: 9 } },
      { is_active: false, _count: { _all: 2 } },
    ]);

    const result = await service.list({ page: 2, pageSize: 10 }, undefined, ACTOR);

    expect(users.findMany).toHaveBeenCalledWith({
      where: { is_admin: true },
      orderBy: [
        { is_active: 'desc' },
        { name: { sort: 'asc', nulls: 'last' } },
        { email: 'asc' },
      ],
      skip: 10,
      take: 10,
      select: {
        id: true,
        name: true,
        email: true,
        admin_role: true,
        is_active: true,
        last_signed_in_at: true,
        created_at: true,
      },
    });
    expect(result).toEqual({
      items: [DTO],
      page: 2,
      pageSize: 10,
      total: 11,
      totalPages: 2,
      activeCount: 9,
      inactiveCount: 2,
    });
  });

  it('counts the whole team for the header in one grouped query, whatever the search', async () => {
    const { users, service } = setup();

    await service.list({ page: 1, pageSize: 10 }, 'sinta', ACTOR);

    expect(users.groupBy).toHaveBeenCalledTimes(1);
    expect(users.groupBy).toHaveBeenCalledWith({
      by: ['is_active'],
      where: { is_admin: true },
      _count: { _all: true },
    });
    expect(users.count).toHaveBeenCalledTimes(1);
  });

  it('takes the total from the grouped counts with no search, with no count query of its own', async () => {
    const { users, service } = setup();
    users.groupBy.mockResolvedValue([{ is_active: true, _count: { _all: 4 } }]);

    const result = await service.list({ page: 1, pageSize: 10 }, undefined, ACTOR);

    expect(users.count).not.toHaveBeenCalled();
    // No inactive Admin means no group for them, which is a count of zero.
    expect(result).toMatchObject({ total: 4, totalPages: 1, activeCount: 4, inactiveCount: 0 });
  });

  it('searches the name and the email, ignoring case', async () => {
    const { users, service } = setup();

    await service.list({ page: 1, pageSize: 10 }, 'Sinta', ACTOR);

    const where = {
      is_admin: true,
      OR: [
        { name: { contains: 'Sinta', mode: 'insensitive' } },
        { email: { contains: 'Sinta', mode: 'insensitive' } },
      ],
    };
    expect(users.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(users.count).toHaveBeenCalledWith({ where });
  });

  // Prisma passes "contains" to ILIKE as it is, so a typed "_" or "%" would match anything.
  it('searches for a typed _, % or \\ as that character, not a wildcard', async () => {
    const { users, service } = setup();

    await service.list({ page: 1, pageSize: 10 }, 'a_b%c\\d', ACTOR);

    expect(users.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          is_admin: true,
          OR: [
            { name: { contains: 'a\\_b\\%c\\\\d', mode: 'insensitive' } },
            { email: { contains: 'a\\_b\\%c\\\\d', mode: 'insensitive' } },
          ],
        },
      }),
    );
  });

  it('marks the signed-in Super Admin, an inactive Admin, and one who never signed in', async () => {
    const { users, service } = setup();
    users.findMany.mockResolvedValue([
      { ...ROW, id: ACTOR, admin_role: 'super_admin' },
      { ...ROW, id: 'user-old', name: null, is_active: false, last_signed_in_at: null },
    ]);

    const { items } = await service.list({ page: 1, pageSize: 10 }, undefined, ACTOR);

    expect(items).toEqual([
      { ...DTO, id: ACTOR, role: 'super_admin', isSelf: true },
      { ...DTO, id: 'user-old', name: null, status: 'inactive', lastSignedInAt: null },
    ]);
  });

  it('answers zero pages for an empty result', async () => {
    const { users, service } = setup();
    users.findMany.mockResolvedValue([]);
    users.count.mockResolvedValue(0);

    await expect(
      service.list({ page: 1, pageSize: 10 }, 'nobody', ACTOR),
    ).resolves.toMatchObject({ items: [], total: 0, totalPages: 0 });
  });
});

describe('AdminUsersService.create', () => {
  const INPUT = { name: 'Sinta Dewi', email: 'sinta@tofly.id', role: 'admin' as const };

  it('adds an active Admin who can sign in at once, and records it', async () => {
    const { tx, users, service } = setup();

    await expect(service.create(INPUT, ACTOR)).resolves.toEqual(DTO);

    expect(users.create).toHaveBeenCalledWith({
      data: {
        name: 'Sinta Dewi',
        email: 'sinta@tofly.id',
        is_admin: true,
        admin_role: 'admin',
        is_active: true,
      },
      select: expect.objectContaining({ id: true, admin_role: true }),
    });
    expect(tx.audit_logs.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        actor_user_id: ACTOR,
        actor_name: 'Gunta',
        actor_role: 'super_admin',
        category: 'akses_admin',
        action: 'admin_added',
        target_type: 'admin',
        target_id: 'user-sinta',
        target_label: 'Sinta Dewi',
        creator_id: null,
        old_values: undefined,
        new_values: { name: 'Sinta Dewi', email: 'sinta@tofly.id', role: 'admin' },
        note: null,
      },
    });
  });

  // "An email already used by any user is refused": a creator's, or a deactivated Admin's.
  it('refuses an email any user already has', async () => {
    const { tx, users, service } = setup();
    users.findUnique.mockImplementation(
      (args: { where: { email?: string } }) =>
        Promise.resolve(args.where.email === 'sinta@tofly.id' ? { id: 'user-x' } : ACTOR_ROW),
    );

    const error = await refusal(service.create(INPUT, ACTOR));

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toEqual({
      message: 'Data admin tidak valid',
      errors: { email: 'Email sudah dipakai' },
    });
    expect(users.create).not.toHaveBeenCalled();
    expect(tx.audit_logs.create).not.toHaveBeenCalled();
  });

  it('refuses the same way when another request took the email first', async () => {
    const { users, service } = setup();
    users.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique', { code: 'P2002', clientVersion: 'test' }),
    );

    const error = await refusal(service.create(INPUT, ACTOR));

    expect((error as UnprocessableEntityException).getResponse()).toMatchObject({
      errors: { email: 'Email sudah dipakai' },
    });
  });

  it('lets any other database error through', async () => {
    const { users, service } = setup();
    users.create.mockRejectedValue(new Error('connection lost'));

    await expect(service.create(INPUT, ACTOR)).rejects.toThrow('connection lost');
  });

  it('fails the add when its entry cannot be written, so it rolls back', async () => {
    const { tx, service } = setup();
    const failure = new Error('log failed');
    tx.audit_logs.create.mockRejectedValue(failure);

    await expect(service.create(INPUT, ACTOR)).rejects.toBe(failure);
  });
});

describe('AdminUsersService.update, the name', () => {
  it('changes the name under a row lock and records the old and new name', async () => {
    const { tx, users, service } = setup();
    targetIs(users, ROW);
    users.update.mockResolvedValue({ ...ROW, name: 'Sinta D.' });

    await expect(service.update('user-sinta', { name: 'Sinta D.' }, ACTOR, false)).resolves.toEqual({
      ...DTO,
      name: 'Sinta D.',
    });

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      users.findUnique.mock.invocationCallOrder[0],
    );
    expect(users.update).toHaveBeenCalledWith({
      where: { id: 'user-sinta' },
      data: { name: 'Sinta D.' },
      select: expect.objectContaining({ id: true }),
    });
    expect(tx.audit_logs.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'admin_changed',
        target_id: 'user-sinta',
        target_label: 'Sinta D.',
        old_values: { name: 'Sinta Dewi' },
        new_values: { name: 'Sinta D.' },
      }),
    });
  });

  // An Admin from before PBI-23 has no name; the entry then names them by email.
  it('labels an Admin who had no name by email in the old values', async () => {
    const { tx, users, service } = setup();
    targetIs(users, { ...ROW, name: null });
    users.update.mockResolvedValue(ROW);

    await service.update('user-sinta', { name: 'Sinta Dewi' }, ACTOR, false);

    expect(tx.audit_logs.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ old_values: { name: null } }),
    });
  });

  it('changes and records nothing when the name is the same', async () => {
    const { tx, users, service } = setup();
    targetIs(users, ROW);

    await expect(service.update('user-sinta', { name: 'Sinta Dewi' }, ACTOR, false)).resolves.toEqual(DTO);
    expect(users.update).not.toHaveBeenCalled();
    expect(tx.audit_logs.create).not.toHaveBeenCalled();
  });

  it.each([
    ['nobody', null],
    ['a creator', { ...ROW, is_admin: false, admin_role: null }],
  ])('answers 404 for %s', async (_label, row) => {
    const { users, service } = setup();
    targetIs(users, row);

    const error = await refusal(service.update('user-x', { name: 'A' }, ACTOR, false));

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).toEqual({
      code: 'ADMIN_NOT_FOUND',
      message: 'Admin tidak ditemukan',
    });
  });
});

describe('AdminUsersService.reactivate', () => {
  const INACTIVE = { ...ROW, is_active: false };

  it('lets a deactivated Admin sign in again and records it', async () => {
    const { tx, users, service } = setup();
    targetIs(users, INACTIVE);
    users.update.mockResolvedValue(ROW);

    await expect(service.reactivate('user-sinta', ACTOR, false)).resolves.toEqual(DTO);

    expect(users.update).toHaveBeenCalledWith({
      where: { id: 'user-sinta' },
      data: { is_active: true },
      select: expect.objectContaining({ is_active: true }),
    });
    expect(tx.audit_logs.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'admin_reactivated',
        target_label: 'Sinta Dewi',
        old_values: { status: 'inactive' },
        new_values: { status: 'active' },
      }),
    });
  });

  // Deactivating one took the email code, so bringing back their Super Admin access does too.
  it('asks for the email code before a deactivated Super Admin is reactivated, changing nothing', async () => {
    const { tx, users, service } = setup();
    targetIs(users, { ...INACTIVE, admin_role: 'super_admin' });

    const error = await refusal(service.reactivate('user-sinta', ACTOR, false));

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toEqual({
      code: 'CONFIRMATION_REQUIRED',
      message: 'Konfirmasi dengan kode yang dikirim ke email kamu dulu.',
    });
    expect(users.update).not.toHaveBeenCalled();
    expect(tx.audit_logs.create).not.toHaveBeenCalled();
  });

  it('reactivates a Super Admin once this session entered the code', async () => {
    const { users, service } = setup();
    targetIs(users, { ...INACTIVE, admin_role: 'super_admin' });
    users.update.mockResolvedValue({ ...ROW, admin_role: 'super_admin' });

    await expect(service.reactivate('user-sinta', ACTOR, true)).resolves.toMatchObject({
      role: 'super_admin',
      status: 'active',
    });
  });

  it('changes and records nothing for an Admin who is already active', async () => {
    const { tx, users, service } = setup();
    targetIs(users, ROW);

    await expect(service.reactivate('user-sinta', ACTOR, false)).resolves.toEqual(DTO);
    expect(users.update).not.toHaveBeenCalled();
    expect(tx.audit_logs.create).not.toHaveBeenCalled();
  });

  it('answers 404 for an id that is no Admin', async () => {
    const { users, service } = setup();
    targetIs(users, null);

    await expect(refusal(service.reactivate('user-x', ACTOR, false))).resolves.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('labels the entry by email for an Admin with no name', async () => {
    const { tx, users, service } = setup();
    targetIs(users, { ...INACTIVE, name: null });
    users.update.mockResolvedValue({ ...ROW, name: null });

    await service.reactivate('user-sinta', ACTOR, false);

    expect(tx.audit_logs.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ target_label: 'sinta@tofly.id' }),
    });
  });
});

const SUPER_ROW = { ...ROW, admin_role: 'super_admin' as const };
const CONFIRMATION_REQUIRED = {
  code: 'CONFIRMATION_REQUIRED',
  message: 'Konfirmasi dengan kode yang dikirim ke email kamu dulu.',
};

/** The Super Admins still active, as the lock taken before a role change or deactivation sees them. */
function activeSupers(tx: ReturnType<typeof setup>['tx'], ...ids: string[]) {
  tx.$queryRaw.mockResolvedValueOnce(
    [...ids, 'user-sinta'].map((id) => ({ id, active_super: ids.includes(id) })),
  );
}

describe('AdminUsersService.create, as Super Admin', () => {
  const INPUT = { name: 'Bima', email: 'bima@tofly.id', role: 'super_admin' as const };

  // AC: "Changing a role (including making someone Super Admin) ... first ask ... for an email code."
  it('asks for the email code before adding a Super Admin', async () => {
    const { users, service } = setup();

    const error = await refusal(service.create(INPUT, ACTOR, false));

    expect((error as HttpException).getStatus()).toBe(403);
    expect((error as HttpException).getResponse()).toEqual(CONFIRMATION_REQUIRED);
    expect(users.create).not.toHaveBeenCalled();
  });

  it('adds a Super Admin once this session confirmed', async () => {
    const { users, service } = setup();
    users.create.mockResolvedValue(SUPER_ROW);

    await expect(service.create(INPUT, ACTOR, true)).resolves.toMatchObject({
      role: 'super_admin',
    });
  });
});

describe('AdminUsersService.update, the role', () => {
  it('changes the role, ends the Admin\'s sessions and records it, once confirmed', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR);
    targetIs(users, ROW);
    users.update.mockResolvedValue(SUPER_ROW);

    await expect(
      service.update('user-sinta', { name: 'Sinta Dewi', role: 'super_admin' }, ACTOR, true),
    ).resolves.toMatchObject({ role: 'super_admin' });

    expect(users.update).toHaveBeenCalledWith({
      where: { id: 'user-sinta' },
      data: { name: 'Sinta Dewi', admin_role: 'super_admin' },
      select: expect.objectContaining({ id: true }),
    });
    // AC: "A role change ends the target's sessions, so the new role applies on their next sign-in."
    expect(tx.app_sessions.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-sinta' } });
    expect(tx.audit_logs.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'admin_changed',
        old_values: { role: 'admin' },
        new_values: { role: 'super_admin' },
      }),
    });
  });

  it('records the name and the role together when both change', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR);
    targetIs(users, ROW);
    users.update.mockResolvedValue({ ...SUPER_ROW, name: 'Sinta D.' });

    await service.update('user-sinta', { name: 'Sinta D.', role: 'super_admin' }, ACTOR, true);

    expect(tx.audit_logs.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        old_values: { name: 'Sinta Dewi', role: 'admin' },
        new_values: { name: 'Sinta D.', role: 'super_admin' },
      }),
    });
  });

  it('asks for the email code before changing a role, changing nothing', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR);
    targetIs(users, ROW);

    const error = await refusal(
      service.update('user-sinta', { name: 'Sinta Dewi', role: 'super_admin' }, ACTOR, false),
    );

    expect((error as HttpException).getResponse()).toEqual(CONFIRMATION_REQUIRED);
    expect(users.update).not.toHaveBeenCalled();
    expect(tx.app_sessions.deleteMany).not.toHaveBeenCalled();
  });

  // The form sends the role it shows; the same role is no role change and needs no code.
  it('renames without a code when the role sent is the one the Admin has', async () => {
    const { tx, users, service } = setup();
    targetIs(users, ROW);
    users.update.mockResolvedValue({ ...ROW, name: 'Sinta D.' });

    await service.update('user-sinta', { name: 'Sinta D.', role: 'admin' }, ACTOR, false);

    expect(users.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { name: 'Sinta D.' } }),
    );
    expect(tx.app_sessions.deleteMany).not.toHaveBeenCalled();
  });

  it('refuses a change to the Super Admin\'s own role', async () => {
    const { users, service } = setup();
    targetIs(users, { ...SUPER_ROW, id: ACTOR });

    const error = await refusal(
      service.update(ACTOR, { name: 'Gunta', role: 'admin' }, ACTOR, true),
    );

    expect((error as HttpException).getResponse()).toEqual({
      message: 'Data admin tidak valid',
      errors: { role: 'Kamu tidak bisa mengubah role akunmu sendiri.' },
    });
  });

  it('lets the Super Admin rename themselves', async () => {
    const { users, service } = setup();
    users.findUnique.mockResolvedValue({ ...SUPER_ROW, id: ACTOR, ...ACTOR_ROW });
    users.update.mockResolvedValue({ ...SUPER_ROW, id: ACTOR, name: 'Gunta S.' });

    await expect(
      service.update(ACTOR, { name: 'Gunta S.', role: 'super_admin' }, ACTOR, false),
    ).resolves.toMatchObject({ name: 'Gunta S.', isSelf: true });
  });

  it('refuses to demote the last active Super Admin', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, 'user-sinta');
    targetIs(users, SUPER_ROW);

    const error = await refusal(
      service.update('user-sinta', { name: 'Sinta Dewi', role: 'admin' }, ACTOR, true),
    );

    expect((error as HttpException).getResponse()).toEqual({
      message: 'Data admin tidak valid',
      errors: { role: 'Minimal harus ada satu Super Admin' },
    });
    expect(users.update).not.toHaveBeenCalled();
  });

  it('demotes a Super Admin while another one stays active', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR, 'user-sinta');
    targetIs(users, SUPER_ROW);
    users.update.mockResolvedValue(ROW);

    await expect(
      service.update('user-sinta', { name: 'Sinta Dewi', role: 'admin' }, ACTOR, true),
    ).resolves.toMatchObject({ role: 'admin' });
  });

  // A deactivated Super Admin does not count towards the active ones, so demoting them is safe.
  it('demotes a deactivated Super Admin whatever the count', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR);
    targetIs(users, { ...SUPER_ROW, is_active: false });
    users.update.mockResolvedValue({ ...ROW, is_active: false });

    await expect(
      service.update('user-sinta', { name: 'Sinta Dewi', role: 'admin' }, ACTOR, true),
    ).resolves.toMatchObject({ role: 'admin' });
  });

  // A, B and C are Super Admins; A demotes B while B demotes A. Once A's change commits, B's
  // request, already past the guard, must not go on to demote A (review on part 2).
  it('refuses a Super Admin who lost the role while waiting for the lock', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, 'user-sinta', 'user-third');
    targetIs(users, SUPER_ROW);

    const error = await refusal(
      service.update('user-sinta', { name: 'Sinta Dewi', role: 'admin' }, ACTOR, true),
    );

    expect((error as HttpException).getStatus()).toBe(403);
    expect((error as HttpException).getResponse()).toEqual({
      code: 'FORBIDDEN',
      message: 'Halaman ini hanya untuk Super Admin',
    });
    expect(users.update).not.toHaveBeenCalled();
  });

  // Every Super Admin row is locked, in id order, before the target is read, so two Super Admins
  // demoting each other wait for one another instead of both passing the count or deadlocking.
  it('locks the active Super Admins and the target before reading the target', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR);
    targetIs(users, ROW);
    users.update.mockResolvedValue(SUPER_ROW);

    await service.update('user-sinta', { name: 'Sinta Dewi', role: 'super_admin' }, ACTOR, true);

    const [query] = tx.$queryRaw.mock.calls[0] as [TemplateStringsArray];
    expect(query.join('?')).toMatch(/order by id for update/);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      users.findUnique.mock.invocationCallOrder[0],
    );
  });
});

describe('AdminUsersService.deactivate', () => {
  it('blocks the Admin, ends their sessions at once and records it, once confirmed', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR);
    targetIs(users, ROW);
    users.update.mockResolvedValue({ ...ROW, is_active: false });

    await expect(service.deactivate('user-sinta', ACTOR, true)).resolves.toMatchObject({
      status: 'inactive',
    });

    expect(users.update).toHaveBeenCalledWith({
      where: { id: 'user-sinta' },
      data: { is_active: false },
      select: expect.objectContaining({ is_active: true }),
    });
    expect(tx.app_sessions.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-sinta' } });
    expect(tx.audit_logs.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'admin_deactivated',
        old_values: { status: 'active' },
        new_values: { status: 'inactive' },
      }),
    });
  });

  it('refuses to deactivate the Super Admin themselves, before asking for a code', async () => {
    const { users, service } = setup();

    const error = await refusal(service.deactivate(ACTOR, ACTOR, false));

    expect((error as HttpException).getStatus()).toBe(409);
    expect((error as HttpException).getResponse()).toEqual({
      code: 'CANNOT_DEACTIVATE_SELF',
      message: 'Kamu tidak bisa mengubah status akunmu sendiri.',
    });
    expect(users.update).not.toHaveBeenCalled();
  });

  it('asks for the email code first', async () => {
    const { users, service } = setup();

    const error = await refusal(service.deactivate('user-sinta', ACTOR, false));

    expect((error as HttpException).getResponse()).toEqual(CONFIRMATION_REQUIRED);
    expect(users.update).not.toHaveBeenCalled();
  });

  it('refuses to deactivate the last active Super Admin', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, 'user-sinta');
    targetIs(users, SUPER_ROW);

    const error = await refusal(service.deactivate('user-sinta', ACTOR, true));

    expect((error as HttpException).getStatus()).toBe(409);
    expect((error as HttpException).getResponse()).toEqual({
      code: 'LAST_SUPER_ADMIN',
      message: 'Minimal harus ada satu Super Admin',
    });
  });

  it('refuses a Super Admin who lost the role while waiting for the lock', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, 'user-third');
    targetIs(users, ROW);

    const error = await refusal(service.deactivate('user-sinta', ACTOR, true));

    expect((error as HttpException).getStatus()).toBe(403);
    expect(users.update).not.toHaveBeenCalled();
    expect(tx.app_sessions.deleteMany).not.toHaveBeenCalled();
  });

  it('changes and records nothing for an Admin already deactivated', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR);
    targetIs(users, { ...ROW, is_active: false });

    await expect(service.deactivate('user-sinta', ACTOR, true)).resolves.toMatchObject({
      status: 'inactive',
    });
    expect(users.update).not.toHaveBeenCalled();
    expect(tx.audit_logs.create).not.toHaveBeenCalled();
  });

  it('answers 404 for an id that is no Admin', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR);
    targetIs(users, null);

    await expect(refusal(service.deactivate('user-x', ACTOR, true))).resolves.toBeInstanceOf(
      NotFoundException,
    );
  });
});

// Mutation testing (Stryker) found these rules held by the code but by no test.
describe('AdminUsersService, rules pinned after mutation testing', () => {
  const SUPER_INPUT = {
    name: 'Bima',
    email: 'bima@tofly.id',
    role: 'super_admin' as const,
  };

  it('looks the email up among every user, reading only the id', async () => {
    const { users, service } = setup();

    await service.create(
      { name: 'Sinta Dewi', email: 'sinta@tofly.id', role: 'admin' },
      ACTOR,
    );

    expect(users.findUnique).toHaveBeenCalledWith({
      where: { email: 'sinta@tofly.id' },
      select: { id: true },
    });
  });

  // A caller that forgets the flag must get the refusal, never the Super Admin (OWASP A01:2025).
  it('treats an add with no confirmation flag as unconfirmed', async () => {
    const { users, service } = setup();

    const error = await refusal(service.create(SUPER_INPUT, ACTOR));

    expect((error as HttpException).getResponse()).toEqual(
      CONFIRMATION_REQUIRED,
    );
    expect(users.create).not.toHaveBeenCalled();
  });

  it('lets a database error other than a duplicate through, not as "Email sudah dipakai"', async () => {
    const { users, service } = setup();
    const conflict = new Prisma.PrismaClientKnownRequestError(
      'Write conflict',
      {
        code: 'P2034',
        clientVersion: 'test',
      },
    );
    users.create.mockRejectedValue(conflict);

    await expect(service.create(SUPER_INPUT, ACTOR, true)).rejects.toBe(
      conflict,
    );
  });

  // "Ubah Admin" with only a name sends no role at all.
  it('lets the Super Admin rename themselves when no role is sent', async () => {
    const { users, service } = setup();
    users.findUnique.mockResolvedValue({
      ...SUPER_ROW,
      id: ACTOR,
      ...ACTOR_ROW,
    });
    users.update.mockResolvedValue({
      ...SUPER_ROW,
      id: ACTOR,
      name: 'Gunta S.',
    });

    await expect(
      service.update(ACTOR, { name: 'Gunta S.' }, ACTOR, false),
    ).resolves.toMatchObject({
      name: 'Gunta S.',
      isSelf: true,
    });
  });

  // A rename locks only the Admin's own row; a role change takes the one lock on every active
  // Super Admin and the target, and no second one.
  it("locks only the Admin's row for a rename", async () => {
    const { tx, users, service } = setup();
    targetIs(users, ROW);
    users.update.mockResolvedValue({ ...ROW, name: 'Sinta D.' });

    await service.update('user-sinta', { name: 'Sinta D.' }, ACTOR, false);

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const [query, id] = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
    ];
    expect(query.join('?')).toBe(
      'select id from users where id = ?::uuid for update',
    );
    expect(id).toBe('user-sinta');
  });

  it('takes one lock, on the Super Admins and the target, for a role change', async () => {
    const { tx, users, service } = setup();
    activeSupers(tx, ACTOR);
    targetIs(users, ROW);
    users.update.mockResolvedValue(SUPER_ROW);

    await service.update(
      'user-sinta',
      { name: 'Sinta Dewi', role: 'super_admin' },
      ACTOR,
      true,
    );

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const [query] = tx.$queryRaw.mock.calls[0] as [TemplateStringsArray];
    expect(query.join('?')).toMatch(/order by id for update/);
  });

  // The lock also returns the target's own row, so a Super Admin demoted while their request
  // waited is in the rows, marked inactive as a Super Admin. Counting that row would let them
  // give the role back to themselves (OWASP A01:2025).
  it('refuses a Super Admin demoted while waiting from giving themselves the role back', async () => {
    const { tx, users, service } = setup();
    tx.$queryRaw.mockResolvedValueOnce([
      { id: ACTOR, active_super: false },
      { id: 'user-third', active_super: true },
    ]);
    users.findUnique.mockResolvedValue({
      ...ROW,
      id: ACTOR,
      name: 'Gunta',
      email: 'gunta@tofly.id',
      admin_role: 'admin',
    });

    const error = await refusal(
      service.update(
        ACTOR,
        { name: 'Gunta', role: 'super_admin' },
        ACTOR,
        true,
      ),
    );

    expect((error as HttpException).getStatus()).toBe(403);
    expect((error as HttpException).getResponse()).toEqual({
      code: 'FORBIDDEN',
      message: 'Halaman ini hanya untuk Super Admin',
    });
    expect(users.update).not.toHaveBeenCalled();
  });
});
