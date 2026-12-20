import {
  HttpException,
  HttpStatus,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AdminConfirmationService,
  CONFIRMATION_WINDOW_MINUTES,
  confirmationEmail,
} from './admin-confirmation.service.js';
import {
  reportDeliveryFailure,
  reportSecurityEvent,
} from '../monitoring/security-events.js';

vi.mock('../monitoring/security-events.js', () => ({
  reportSecurityEvent: vi.fn(),
  reportDeliveryFailure: vi.fn(),
}));

// SCRUM-246 (PBI-23): "Changing a role (including making someone Super Admin) and deactivating an
// Admin first ask the Super Admin for an email code. One confirmation covers these actions for 15
// minutes." (OWASP A07:2025 Identification and Authentication Failures)

const NOW = new Date('2026-11-21T10:00:00.000Z');
const USER = 'user-super';
const SESSION = 'session-cookie-id';
const CODE = '482193';
// A stand-in HMAC that, like the real one, does not carry the code in the clear.
const hash = (subject: string, code: string) =>
  `h(${subject}|${[...code].reverse().join('')})`;
const HASH = hash(`confirm:${USER}`, CODE);

function minutes(n: number): Date {
  return new Date(NOW.getTime() + n * 60_000);
}

function setup({ recent = 0, latest = null as unknown } = {}) {
  const codes = {
    count: vi.fn().mockResolvedValue(recent),
    create: vi.fn().mockResolvedValue({ id: 'code-1' }),
    findFirst: vi.fn().mockResolvedValue(latest),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const tx = {
    admin_confirmation_codes: codes,
    $executeRaw: vi.fn().mockResolvedValue(1),
  };
  const prisma = {
    users: {
      findUnique: vi.fn().mockResolvedValue({ email: 'gunta@tofly.id' }),
    },
    admin_confirmation_codes: codes,
    // A try taken on the code: the attempts it now has, or no row when none could be taken.
    $queryRaw: vi.fn().mockResolvedValue([{ attempts: 1 }]),
    $transaction: vi.fn((work: (client: typeof tx) => Promise<unknown>) =>
      work(tx),
    ),
  };
  const sender = { send: vi.fn().mockResolvedValue(undefined) };
  const sessions = { confirm: vi.fn().mockResolvedValue(true) };
  const service = new AdminConfirmationService(
    prisma as never,
    sender,
    hash,
    sessions,
    () => NOW,
    () => CODE,
  );
  return { prisma, tx, codes, sender, sessions, service };
}

async function refusal(promise: Promise<unknown>): Promise<HttpException> {
  return promise.then(
    () => {
      throw new Error('expected a refusal');
    },
    (error: HttpException) => error,
  );
}

describe('AdminConfirmationService.request', () => {
  it('stores only an HMAC of a ten-minute code and emails it to the Super Admin', async () => {
    const { codes, sender, service } = setup();

    await expect(service.request(USER)).resolves.toEqual({ validMinutes: 10 });

    expect(codes.create).toHaveBeenCalledWith({
      data: {
        user_id: USER,
        code_hash: HASH,
        created_at: NOW,
        expires_at: minutes(10),
      },
      select: { id: true },
    });
    expect(sender.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'gunta@tofly.id',
        subject: 'Kode konfirmasi Tofly',
        text: expect.stringContaining(CODE),
      }),
    );
    // The email names every change the code guards, adding a Super Admin included.
    expect(sender.send.mock.calls[0][0].text).toContain(
      'mengubah role, menambah Super Admin, atau menonaktifkan Admin',
    );
    expect(JSON.stringify(codes.create.mock.calls)).not.toContain(CODE);
  });

  // The app builds it with the real clock and the login code generator.
  it('dates a code from the real clock and makes six random digits by default', async () => {
    const { prisma, codes, sender, sessions } = setup();
    const service = new AdminConfirmationService(prisma as never, sender, hash, sessions);
    const before = Date.now();

    await service.request(USER);

    const [{ data }] = codes.create.mock.calls[0] as [{ data: { expires_at: Date } }];
    expect(data.expires_at.getTime()).toBeGreaterThanOrEqual(before + 10 * 60_000);
    expect(data.expires_at.getTime()).toBeLessThanOrEqual(Date.now() + 10 * 60_000);
    expect(sender.send.mock.calls[0][0].text).toMatch(/: \d{6}\n/);
  });

  // One request at a time per Super Admin, so two at once cannot both take the last slot.
  it('counts the last hour under a per-user lock in one transaction', async () => {
    const { tx, codes, service } = setup();

    await service.request(USER);

    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(codes.count).toHaveBeenCalledWith({
      where: { user_id: USER, created_at: { gt: minutes(-60) } },
    });
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      codes.count.mock.invocationCallOrder[0],
    );
  });

  it('refuses a sixth request within the hour with 429, sending nothing', async () => {
    const { codes, sender, service } = setup({ recent: 5 });
    codes.findFirst.mockResolvedValue({ created_at: minutes(-45) });

    const error = await refusal(service.request(USER));

    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error.getResponse()).toEqual({
      code: 'CONFIRMATION_LIMITED',
      message: 'Terlalu banyak permintaan. Coba lagi dalam 15 menit.',
      retryAfterMinutes: 15,
    });
    expect(codes.findFirst).toHaveBeenCalledWith({
      where: { user_id: USER, created_at: { gt: minutes(-60) } },
      orderBy: { created_at: 'asc' },
      select: { created_at: true },
    });
    expect(codes.create).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });

  // Kept and marked used rather than deleted, so a mail outage still counts toward five an hour.
  it('kills the code it stored when the email cannot be sent, keeping it in the hourly count, and says so', async () => {
    const { codes, sender, service } = setup();
    sender.send.mockRejectedValue(new Error('smtp down'));

    const error = await refusal(service.request(USER));

    expect(error.getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(error.getResponse()).toEqual({
      code: 'CONFIRMATION_NOT_SENT',
      message: 'Kode gagal dikirim. Coba lagi.',
    });
    expect(codes.updateMany).toHaveBeenCalledWith({
      where: { id: 'code-1' },
      data: { used_at: NOW },
    });
  });

  it('answers 401 when the Super Admin no longer exists', async () => {
    const { prisma, service } = setup();
    prisma.users.findUnique.mockResolvedValue(null);

    await expect(refusal(service.request(USER))).resolves.toMatchObject({
      status: 401,
    });
  });
});

describe('AdminConfirmationService.verify', () => {
  const LIVE = {
    id: 'code-1',
    code_hash: HASH,
    expires_at: minutes(5),
    attempts: 0,
    used_at: null,
  };

  /** The SQL and values of the try taken on the code. */
  function tryTaken(prisma: ReturnType<typeof setup>['prisma']) {
    const [strings, ...values] = prisma.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    return { sql: strings.join('?'), values };
  }

  it('claims a right code and confirms this session for 15 minutes', async () => {
    const { prisma, codes, sessions, service } = setup({ latest: LIVE });

    await expect(service.verify(USER, SESSION, CODE)).resolves.toEqual({
      confirmedUntil: minutes(CONFIRMATION_WINDOW_MINUTES).toISOString(),
    });

    expect(codes.findFirst).toHaveBeenCalledWith({
      where: { user_id: USER },
      orderBy: { created_at: 'desc' },
      select: {
        id: true,
        code_hash: true,
        expires_at: true,
        attempts: true,
        used_at: true,
      },
    });
    expect(codes.updateMany).toHaveBeenCalledWith({
      where: { id: 'code-1', used_at: null },
      data: { used_at: NOW },
    });
    // The try is taken before the code is even compared.
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      codes.updateMany.mock.invocationCallOrder[0],
    );
    expect(sessions.confirm).toHaveBeenCalledWith(SESSION, minutes(15));
  });

  it('takes a try in one statement that holds only while the code is live and has tries left', async () => {
    const { prisma, service } = setup({ latest: LIVE });

    await service.verify(USER, SESSION, CODE);

    const { sql, values } = tryTaken(prisma);
    expect(sql).toMatch(/update admin_confirmation_codes\s+set attempts = attempts \+ 1/i);
    expect(sql).toMatch(/used_at is null/i);
    expect(sql).toMatch(/expires_at > \?/i);
    expect(sql).toMatch(/attempts < \?/i);
    expect(sql).toMatch(/returning attempts/i);
    expect(values).toEqual(['code-1', NOW, 5]);
  });

  // Twenty guesses at once read the same live row; only five can take a try, so a right code
  // among them is compared only if it is one of those five (OWASP A07:2025).
  it('refuses even a right code when parallel guesses already took the five tries', async () => {
    const { prisma, codes, sessions, service } = setup({ latest: LIVE });
    prisma.$queryRaw.mockResolvedValue([]);

    const error = await refusal(service.verify(USER, SESSION, CODE));

    expect(error.getResponse()).toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
    expect(codes.updateMany).not.toHaveBeenCalled();
    expect(sessions.confirm).not.toHaveBeenCalled();
  });

  it('counts a wrong code and says how many tries are left after its own', async () => {
    const { prisma, codes, sessions, service } = setup({
      latest: { ...LIVE, attempts: 1 },
    });
    prisma.$queryRaw.mockResolvedValue([{ attempts: 2 }]);

    const error = await refusal(service.verify(USER, SESSION, '000000'));

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(error.getResponse()).toEqual({
      code: 'CONFIRMATION_WRONG',
      message: 'Kode salah. Sisa 3 percobaan.',
      attemptsLeft: 3,
    });
    expect(codes.updateMany).not.toHaveBeenCalled();
    expect(sessions.confirm).not.toHaveBeenCalled();
  });

  // The row was read before other guesses landed; the tries left come from the count after this
  // one's, never from the row as it was read.
  it('says the tries left as of its own try, not as of the row it read', async () => {
    const { prisma, service } = setup({ latest: { ...LIVE, attempts: 0 } });
    prisma.$queryRaw.mockResolvedValue([{ attempts: 4 }]);

    const error = await refusal(service.verify(USER, SESSION, '000000'));

    expect(error.getResponse()).toMatchObject({
      code: 'CONFIRMATION_WRONG',
      attemptsLeft: 1,
    });
  });

  it('kills the code on its fifth wrong try', async () => {
    const { prisma, service } = setup({ latest: { ...LIVE, attempts: 4 } });
    prisma.$queryRaw.mockResolvedValue([{ attempts: 5 }]);

    const error = await refusal(service.verify(USER, SESSION, '000000'));

    expect(error.getResponse()).toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
  });

  it('reads a wrong try that lost the race to the limit as expired', async () => {
    const { prisma, service } = setup({ latest: { ...LIVE, attempts: 1 } });
    prisma.$queryRaw.mockResolvedValue([]);

    const error = await refusal(service.verify(USER, SESSION, '000000'));

    expect(error.getResponse()).toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
  });

  it.each([
    ['no code was asked for', null],
    ['the code expired', { ...LIVE, expires_at: NOW }],
    ['the code was used', { ...LIVE, used_at: minutes(-1) }],
    ['the code had five wrong tries', { ...LIVE, attempts: 5 }],
  ])('answers expired when %s', async (_label, latest) => {
    const { sessions, service } = setup({ latest });

    const error = await refusal(service.verify(USER, SESSION, CODE));

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(error.getResponse()).toEqual({
      code: 'CONFIRMATION_EXPIRED',
      message: 'Kode sudah kedaluwarsa. Kirim ulang kode.',
    });
    expect(sessions.confirm).not.toHaveBeenCalled();
  });

  // Of two submissions of the same code, only the one that claims it confirms.
  it('answers expired when another submission claimed the code first', async () => {
    const { codes, sessions, service } = setup({ latest: LIVE });
    codes.updateMany.mockResolvedValue({ count: 0 });

    const error = await refusal(service.verify(USER, SESSION, CODE));

    expect(error.getResponse()).toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
    expect(sessions.confirm).not.toHaveBeenCalled();
  });

  it('answers 401 when the session is gone', async () => {
    const { sessions, service } = setup({ latest: LIVE });
    sessions.confirm.mockResolvedValue(false);

    await expect(
      refusal(service.verify(USER, SESSION, CODE)),
    ).resolves.toMatchObject({
      status: 401,
    });
  });
});

// What Sentry hears about these codes. A Super Admin code guards role changes and deactivation, so
// a burst of requests or a code guessed to death is worth an alert (OWASP A09:2025, A07:2025).
describe('AdminConfirmationService monitoring', () => {
  // Other suites in this file call the services too, so start from no recorded calls.
  beforeEach(() => vi.clearAllMocks());
  const LIVE = {
    id: 'code-1',
    code_hash: HASH,
    expires_at: minutes(5),
    attempts: 0,
    used_at: null,
  };

  it('reports a sixth request within the hour as rate limited', async () => {
    const { codes, service } = setup({ recent: 5 });
    codes.findFirst.mockResolvedValue({ created_at: minutes(-45) });

    await refusal(service.request(USER));

    expect(reportSecurityEvent).toHaveBeenCalledExactlyOnceWith(
      'admin_confirmation.rate_limited',
      { userId: USER },
    );
  });

  it('reports a code that could not be emailed, with the error it failed on', async () => {
    const { sender, service } = setup();
    const failure = new Error('smtp down');
    sender.send.mockRejectedValue(failure);

    await refusal(service.request(USER));

    expect(reportDeliveryFailure).toHaveBeenCalledExactlyOnceWith(
      'admin_confirmation',
      failure,
    );
  });

  it('reports the fifth wrong try, which kills the code, as a lock-out', async () => {
    const { prisma, service } = setup({ latest: { ...LIVE, attempts: 4 } });
    prisma.$queryRaw.mockResolvedValue([{ attempts: 5 }]);

    await refusal(service.verify(USER, SESSION, '000000'));

    expect(reportSecurityEvent).toHaveBeenCalledExactlyOnceWith(
      'admin_confirmation.locked_out',
      { userId: USER },
    );
  });

  it('stays quiet for a sent code, a right code and a wrong try with tries left', async () => {
    const { prisma, service } = setup({ latest: LIVE });

    await service.request(USER);
    await service.verify(USER, SESSION, CODE);
    prisma.$queryRaw.mockResolvedValue([{ attempts: 2 }]);
    await refusal(service.verify(USER, SESSION, '000000'));

    expect(reportSecurityEvent).not.toHaveBeenCalled();
    expect(reportDeliveryFailure).not.toHaveBeenCalled();
  });
});

// Mutation testing (Stryker) found these held by the code but by no test.
describe('AdminConfirmationService, pinned after mutation testing', () => {
  it('writes the whole confirmation email, from Tofly', () => {
    expect(confirmationEmail('gunta@tofly.id', CODE)).toEqual({
      to: 'gunta@tofly.id',
      senderName: 'Tofly',
      subject: 'Kode konfirmasi Tofly',
      text: [
        'Kode konfirmasi Tofly kamu: 482193',
        '',
        'Kode ini dipakai untuk mengubah role, menambah Super Admin, atau menonaktifkan Admin di Pengguna Admin.',
        'Kode berlaku selama 10 menit. Jangan bagikan kode ini kepada siapa pun.',
        '',
        'Kalau kamu tidak meminta kode ini, segera hubungi tim Tofly.',
      ].join('\n'),
    });
  });

  it("reads only the Super Admin's own email, by their id", async () => {
    const { prisma, service } = setup();

    await service.request(USER);

    expect(prisma.users.findUnique).toHaveBeenCalledWith({
      where: { id: USER },
      select: { email: true },
    });
  });

  it('takes the per-user lock as a transaction-scoped advisory lock on this Super Admin', async () => {
    const { tx, service } = setup();

    await service.request(USER);

    const [query, subject] = tx.$executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
    ];
    expect(query.join('?')).toBe('select pg_advisory_xact_lock(hashtext(?))');
    expect(subject).toBe(`confirm:${USER}`);
  });
});
