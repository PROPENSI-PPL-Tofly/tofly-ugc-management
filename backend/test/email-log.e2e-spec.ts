import { randomUUID } from 'node:crypto';
import { type Prisma, PrismaClient } from '@prisma/client';
import { PrismaEmailLogStore } from '../src/email/email-log-store.js';

// The email_log table itself (PBI-11, SCRUM-307): one row per email an event sends to a recipient,
// so a retried event never sends twice (AC 8) and a failed send keeps what the 08:00 run needs to
// try again (AC 9). Its API-role grants and RLS are held by data-api-access.e2e-spec.ts.

describe('email_log (e2e)', () => {
  const prisma = new PrismaClient();
  const eventKey = `e2e-${randomUUID()}`;

  afterAll(async () => {
    await prisma.$executeRaw`delete from email_log where event_key = ${eventKey}`;
    await prisma.$disconnect();
  });

  /** Inserts one row; answers the error, if any. */
  function insert(
    recipient: string,
    extra: { status?: string; attempts?: number } = {},
  ): Promise<unknown> {
    return prisma.$executeRaw`
      insert into email_log (event_key, template, recipient, payload, status, attempts)
      values (${eventKey}, 'content_scheduled', ${recipient},
              ${JSON.stringify({ contentName: 'Evg_1' })}::jsonb,
              ${extra.status ?? 'pending'}::email_status, ${extra.attempts ?? 0})`
      .then(() => null)
      .catch((error: unknown) => error);
  }

  it('stores an email with its template data, pending, not yet tried', async () => {
    expect(await insert('salsa@example.com')).toBeNull();

    const [row] = await prisma.$queryRaw<
      {
        id: string;
        template: string;
        payload: unknown;
        status: string;
        attempts: number;
        last_error: string | null;
        sent_at: Date | null;
        created_at: Date;
      }[]
    >`
      select id, template, payload, status::text, attempts, last_error, sent_at, created_at
      from email_log where event_key = ${eventKey} and recipient = 'salsa@example.com'`;
    expect(row).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      template: 'content_scheduled',
      payload: { contentName: 'Evg_1' },
      status: 'pending',
      attempts: 0,
      last_error: null,
      sent_at: null,
      created_at: expect.any(Date),
    });
  });

  // AC 8: the unique key is what stops a retried event from sending a second email.
  it('refuses a second email for the same event and recipient', async () => {
    expect(String(await insert('salsa@example.com'))).toMatch(
      /23505[\s\S]*Key \(event_key, recipient\)/,
    );
  });

  it('sends the same event to another recipient', async () => {
    expect(await insert('rina@example.com')).toBeNull();
  });

  // Review on #253 (Kak Satria): sending marks a row whose mail server was already asked.
  it('marks an email sending', async () => {
    expect(await insert('sending@example.com', { status: 'sending' })).toBeNull();
  });

  it('knows only pending, sending, sent and failed', async () => {
    expect(String(await insert('x@example.com', { status: 'bounced' }))).toMatch(
      /invalid input value for enum email_status/,
    );
  });

  // AC 9: up to 3 attempts in total.
  it.each([-1, 4])('refuses %i attempts', async (attempts) => {
    expect(String(await insert(`a${attempts}@example.com`, { attempts }))).toMatch(
      /violates check constraint/,
    );
  });

  // Profiling: every email ever sent stays in this table, yet the 08:00 run reads only the unsent
  // ones (failedToRetry, closeStuckSending). Without this index both read every row; on 200,000
  // rows EXPLAIN ANALYZE showed a sequential scan of 11.8 ms and 19.8 ms.
  it('indexes the rows by status and last change, for the 08:00 run', async () => {
    const indexes = await prisma.$queryRaw<{ indexdef: string }[]>`
      select indexdef from pg_indexes
      where tablename = 'email_log' and indexname = 'email_log_status_updated_idx'`;
    expect(indexes.map((index) => index.indexdef)).toEqual([
      expect.stringContaining('(status, updated_at)'),
    ]);
  });

  // Prisma logs a date parameter as text ("2026-12-07 08:00:00.000 UTC"); bound back as text it
  // cannot be compared with updated_at, so it goes back as a Date.
  const LOGGED_DATE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)? UTC$/;
  function asBound(value: unknown): unknown {
    return typeof value === 'string' && LOGGED_DATE.test(value)
      ? new Date(value.replace(' ', 'T').replace(' UTC', 'Z'))
      : value;
  }

  // The plan of the email_log statement that `run` sends through the store. Full scans are off:
  // on this small test table one is always cheapest, so the plan answers whether the statement
  // can use an index at all.
  async function planOf(run: (store: PrismaEmailLogStore) => Promise<unknown>): Promise<string> {
    const logged = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
    const sent: Prisma.QueryEvent[] = [];
    logged.$on('query', (event) => sent.push(event));
    try {
      await run(new PrismaEmailLogStore(logged));
    } finally {
      await logged.$disconnect();
    }

    const [statement] = sent.filter((event) => /^(SELECT|UPDATE) .*"email_log"/s.test(event.query));
    const params = (JSON.parse(statement.params) as unknown[]).map(asBound);
    return prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      const rows = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
        `EXPLAIN ${statement.query}`,
        ...params,
      );
      return rows.map((row) => row['QUERY PLAN']).join('\n');
    });
  }

  // Guards the index against later changes: the statements the 08:00 run really sends, taken from
  // the store, must still reach their rows through it by status, its first column. Without a match
  // on status the index is walked end to end, no cheaper than reading the table. A filter changed
  // that way fails here, not on a large table in production. At 1970 both read and change no row.
  it.each([
    ['failedToRetry', (store: PrismaEmailLogStore) => store.failedToRetry(new Date(0))],
    ['closeStuckSending', (store: PrismaEmailLogStore) => store.closeStuckSending(new Date(0))],
  ])('lets %s read only its statuses through that index', async (_, run) => {
    const plan = await planOf(run);
    const conditions = plan.split('\n').filter((line) => line.includes('Index Cond:'));

    expect(plan).toContain('email_log_status_updated_idx');
    expect(plan).not.toContain('Seq Scan');
    expect(conditions.length).toBeGreaterThan(0);
    for (const condition of conditions) expect(condition).toMatch(/Index Cond: \(\(?status = /);
  });
});
