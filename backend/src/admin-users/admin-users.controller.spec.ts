import {
  BadRequestException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import type { Response } from 'express';
import type { AdminRequest } from '../auth/admin.guard.js';
import { SuperAdminGuard } from '../auth/super-admin.guard.js';
import { AdminUsersController } from './admin-users.controller.js';
import type { AppSessionService } from '../auth/session/session.service.js';
import type { AdminConfirmationService } from './admin-confirmation.service.js';
import type { AdminEmailChangeService } from './admin-email-change.service.js';
import type { AdminUsersService } from './admin-users.service.js';

// SCRUM-246 (PBI-23): "Pengguna Admin" answers Super Admins only (AC 3, OWASP A01:2025).

const SUPER: Pick<AdminRequest, 'principal'> = {
  principal: { userId: 'user-super', role: 'admin', adminRole: 'super_admin' },
};
const ID = '0b8f2a8e-4a39-4f4e-9d61-2f1f6f1c0a11';

const COOKIE = '__session';

function setup(confirmed = false) {
  const service = {
    list: vi.fn().mockResolvedValue({ items: [] }),
    create: vi.fn().mockResolvedValue({ id: 'new' }),
    update: vi.fn().mockResolvedValue({ id: ID }),
    reactivate: vi.fn().mockResolvedValue({ id: ID }),
    deactivate: vi.fn().mockResolvedValue({ id: ID }),
  };
  const sessions = {
    cookieName: vi.fn(() => COOKIE),
    isConfirmed: vi.fn().mockResolvedValue(confirmed),
    confirmedUntil: vi.fn().mockResolvedValue(null),
    logout: vi.fn().mockResolvedValue(undefined),
  };
  const confirmation = {
    request: vi.fn().mockResolvedValue({ validMinutes: 10 }),
    verify: vi.fn().mockResolvedValue({ confirmedUntil: 'later' }),
  };
  const emailChange = {
    request: vi
      .fn()
      .mockResolvedValue({ changeId: 'change-1', validMinutes: 10 }),
    confirm: vi.fn().mockResolvedValue({ admin: { id: ID }, signedOut: false }),
  };
  const controller = new AdminUsersController(
    service as unknown as AdminUsersService,
    sessions as unknown as AppSessionService,
    confirmation as unknown as AdminConfirmationService,
    emailChange as unknown as AdminEmailChangeService,
  );
  return { service, sessions, confirmation, emailChange, controller };
}

const SIGNED_IN = { ...SUPER, cookies: { [COOKIE]: 'opaque-id' } };

describe('AdminUsersController', () => {
  it('is guarded by SuperAdminGuard', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminUsersController)).toEqual([
      SuperAdminGuard,
    ]);
  });

  it('lists 10 a page with the trimmed search, for the signed-in Super Admin', async () => {
    const { service, controller } = setup();

    await controller.list(2, '  sinta ', SUPER);

    expect(service.list).toHaveBeenCalledWith(
      { page: 2, pageSize: 10 },
      'sinta',
      'user-super',
    );
  });

  // PBI-23 (AC 11): one code covers 15 minutes on this session, so the page has to know a
  // confirmation it did not see being given, after a reload or a later visit.
  it('tells the page until when its session stays confirmed', async () => {
    const { sessions, controller } = setup();
    sessions.confirmedUntil.mockResolvedValue(
      new Date('2026-11-28T02:00:00.000Z'),
    );

    const answer = await controller.list(1, undefined, SIGNED_IN);

    expect(sessions.confirmedUntil).toHaveBeenCalledWith('opaque-id');
    expect(answer).toMatchObject({
      items: [],
      confirmedUntil: '2026-11-28T02:00:00.000Z',
    });
  });

  it('tells the page nothing is confirmed when the session holds no confirmation', async () => {
    const { controller } = setup();

    await expect(
      controller.list(1, undefined, SIGNED_IN),
    ).resolves.toMatchObject({
      confirmedUntil: null,
    });
  });

  it.each([
    ['a page below 1', 0, undefined],
    ['a search over 100 characters', 1, 'q'.repeat(101)],
  ])('answers 400 for %s', async (_label, page, q) => {
    const { controller } = setup();

    await expect(controller.list(page, q, SUPER)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('adds an Admin from a checked body, saying whether this session confirmed', async () => {
    const { service, sessions, controller } = setup(true);

    await controller.create(
      { name: 'Sinta', email: 'Sinta@Tofly.id', role: 'admin' },
      SIGNED_IN,
    );

    expect(sessions.isConfirmed).toHaveBeenCalledWith('opaque-id');
    expect(service.create).toHaveBeenCalledWith(
      { name: 'Sinta', email: 'sinta@tofly.id', role: 'admin' },
      'user-super',
      true,
    );
  });

  // SuperAdminGuard lets no request without a session through; if one came, it is unconfirmed.
  it('reads a request with no session cookie as unconfirmed', async () => {
    const { sessions, controller } = setup();

    await controller.deactivate(ID, SUPER);

    expect(sessions.isConfirmed).toHaveBeenCalledWith('');
  });

  it('refuses a body with wrong fields before the service runs', async () => {
    const { service, controller } = setup();

    await expect(controller.create({}, SUPER)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(service.create).not.toHaveBeenCalled();
  });

  it("changes an Admin's name and role, saying whether this session confirmed", async () => {
    const { service, controller } = setup();

    await controller.update(
      ID,
      { name: ' Sinta D. ', role: 'super_admin' },
      SIGNED_IN,
    );

    expect(service.update).toHaveBeenCalledWith(
      ID,
      { name: 'Sinta D.', role: 'super_admin' },
      'user-super',
      false,
    );
  });

  it('deactivates an Admin, answering 200', async () => {
    const { service, controller } = setup(true);

    await controller.deactivate(ID, SIGNED_IN);

    expect(service.deactivate).toHaveBeenCalledWith(ID, 'user-super', true);
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        AdminUsersController.prototype.deactivate,
      ),
    ).toBe(200);
  });

  it('emails a confirmation code to the signed-in Super Admin', async () => {
    const { confirmation, controller } = setup();

    await expect(controller.requestConfirmation(SIGNED_IN)).resolves.toEqual({
      validMinutes: 10,
    });
    expect(confirmation.request).toHaveBeenCalledWith('user-super');
  });

  it('checks a confirmation code for this session', async () => {
    const { confirmation, controller } = setup();

    await controller.verifyConfirmation({ code: '482193' }, SIGNED_IN);

    expect(confirmation.verify).toHaveBeenCalledWith(
      'user-super',
      'opaque-id',
      '482193',
    );
  });

  it('refuses a code that is not six digits before checking it', async () => {
    const { confirmation, controller } = setup();

    await expect(
      controller.verifyConfirmation({ code: 'abc' }, SIGNED_IN),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(confirmation.verify).not.toHaveBeenCalled();
  });

  it('reactivates an Admin, answering 200, passing on whether this session entered the code', async () => {
    const { service, sessions, controller } = setup(true);

    await controller.reactivate(ID, SIGNED_IN);

    expect(sessions.isConfirmed).toHaveBeenCalledWith('opaque-id');
    expect(service.reactivate).toHaveBeenCalledWith(ID, 'user-super', true);
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        AdminUsersController.prototype.reactivate,
      ),
    ).toBe(200);
  });

  // AdminGuard's local stand-in lets a request with no session through; no actor, no change.
  it.each([
    ['list', (c: AdminUsersController) => c.list(1, undefined, {})],
    [
      'create',
      (c: AdminUsersController) =>
        c.create({ name: 'A', email: 'a@t.id', role: 'admin' }, {}),
    ],
    ['update', (c: AdminUsersController) => c.update(ID, { name: 'A' }, {})],
    ['reactivate', (c: AdminUsersController) => c.reactivate(ID, {})],
    ['deactivate', (c: AdminUsersController) => c.deactivate(ID, {})],
    ['request a code', (c: AdminUsersController) => c.requestConfirmation({})],
    [
      'verify a code',
      (c: AdminUsersController) => c.verifyConfirmation({ code: '482193' }, {}),
    ],
  ])('answers 401 to %s with no signed-in Admin', async (_label, act) => {
    const { controller } = setup();

    await expect(act(controller)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

// SCRUM-330: "Ganti Email", for a regular Admin or the Super Admin themselves; the service decides
// whose email may change, so the routes only hand it who asks, whose email and the checked body.
describe('AdminUsersController, Ganti Email (OWASP A01:2025)', () => {
  const CHANGE = '6d2c1b0a-9f8e-4d7c-b6a5-4433221100ff';
  // Used only after a change of their own email; these confirm other Admins.
  const response = { clearCookie: vi.fn() } as unknown as Response;

  it('asks for a code with the signed-in Super Admin, the target and the checked address, answering 200', async () => {
    const { emailChange, controller } = setup();

    const answer = await controller.requestEmailChange(
      ID,
      { email: ' Bimo.Baru@Tofly.ID ' },
      SUPER,
    );

    expect(emailChange.request).toHaveBeenCalledWith(
      'user-super',
      ID,
      'bimo.baru@tofly.id',
    );
    expect(answer).toEqual({ changeId: 'change-1', validMinutes: 10 });
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        AdminUsersController.prototype.requestEmailChange,
      ),
    ).toBe(200);
  });

  it('refuses an address that is no address before the service runs', async () => {
    const { emailChange, controller } = setup();

    await expect(
      controller.requestEmailChange(ID, { email: 'bimo' }, SUPER),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(emailChange.request).not.toHaveBeenCalled();
  });

  it('confirms with the signed-in Super Admin, the target, the challenge and the six digits, answering 200', async () => {
    const { emailChange, controller } = setup();

    const answer = await controller.confirmEmailChange(
      ID,
      CHANGE,
      { code: ' 482193 ' },
      SIGNED_IN,
      response,
    );

    expect(emailChange.confirm).toHaveBeenCalledWith(
      'user-super',
      ID,
      CHANGE,
      '482193',
    );
    expect(answer).toEqual({ admin: { id: ID }, signedOut: false });
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        AdminUsersController.prototype.confirmEmailChange,
      ),
    ).toBe(200);
  });

  it('refuses a code that is not six digits before checking it', async () => {
    const { emailChange, controller } = setup();

    await expect(
      controller.confirmEmailChange(
        ID,
        CHANGE,
        { code: '4821' },
        SIGNED_IN,
        response,
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(emailChange.confirm).not.toHaveBeenCalled();
  });

  it.each([
    [
      'asking for a code',
      (c: AdminUsersController) =>
        c.requestEmailChange(ID, { email: 'bimo.baru@tofly.id' }, {}),
    ],
    [
      'confirming',
      (c: AdminUsersController) =>
        c.confirmEmailChange(ID, CHANGE, { code: '482193' }, {}, response),
    ],
  ])(
    'answers 401 to %s with no Super Admin behind the request',
    async (_, call) => {
      const { emailChange, controller } = setup();

      await expect(call(controller)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(emailChange.request).not.toHaveBeenCalled();
      expect(emailChange.confirm).not.toHaveBeenCalled();
    },
  );
});

// SCRUM-330: a Super Admin who changed their own email has had every session ended, this one too,
// so the browser's copy of it goes in the same answer, and only once the change is committed.
describe('AdminUsersController, Ganti Email of your own address (OWASP A07:2025)', () => {
  const CHANGE = '6d2c1b0a-9f8e-4d7c-b6a5-4433221100ff';
  const response = { clearCookie: vi.fn() } as unknown as Response;

  it('removes the session cookie after a committed change of their own email', async () => {
    const { emailChange, sessions, controller } = setup();
    emailChange.confirm.mockResolvedValue({
      admin: { id: 'user-super' },
      signedOut: true,
    });

    const answer = await controller.confirmEmailChange(
      'user-super',
      CHANGE,
      { code: '482193' },
      SIGNED_IN,
      response,
    );

    expect(sessions.logout).toHaveBeenCalledWith('opaque-id', response);
    expect(answer).toEqual({ admin: { id: 'user-super' }, signedOut: true });
  });

  it('keeps the session of a Super Admin who changed another Admin email', async () => {
    const { sessions, controller } = setup();

    await controller.confirmEmailChange(
      ID,
      CHANGE,
      { code: '482193' },
      SIGNED_IN,
      response,
    );

    expect(sessions.logout).not.toHaveBeenCalled();
  });

  it('keeps the session and its cookie when the change is refused', async () => {
    const { emailChange, sessions, controller } = setup();
    const refused = new UnprocessableEntityException({
      code: 'CONFIRMATION_WRONG',
    });
    emailChange.confirm.mockRejectedValue(refused);

    await expect(
      controller.confirmEmailChange(
        'user-super',
        CHANGE,
        { code: '482193' },
        SIGNED_IN,
        response,
      ),
    ).rejects.toBe(refused);
    expect(sessions.logout).not.toHaveBeenCalled();
  });
});
