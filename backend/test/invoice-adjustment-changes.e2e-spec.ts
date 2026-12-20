import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { jakartaMidnight } from '../src/creators/evergreen.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { RateFormulaService } from '../src/rate-formula/rate-formula.service.js';
import { readVersion } from './creator-invoices.js';
import { as, signIn, signInAsAdmin } from './sessions.js';

// SCRUM-318 (PBI-32, 32.2): the Admin edits or deletes an adjustment until the creator
// acknowledges, every change is kept for "Aktivitas" and Log Aktivitas, and an acknowledgement
// names the version the creator read, so an amount changed after that is never accepted unseen.

const MARKER = 'e2e-adjustment-changes';

const FORMULA = {
  latePenaltyPerDay: 50_000,
  maxPenaltyDays: 3,
  specificBonus: 100_000,
  performanceBonus: {
    instagram: {
      metric: 'views',
      tiers: [{ threshold: 10_000, bonus: 150_000 }],
    },
    tiktok: { metric: 'views', tiers: [{ threshold: 10_000, bonus: 150_000 }] },
  },
} as const;

/** A calendar day relative to today in Jakarta. */
function day(offset: number): Date {
  const today = jakartaMidnight(new Date());
  return new Date(
    Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() + offset,
    ),
  );
}

interface Detail {
  total: number;
  version: number;
  adjustments: { id: string; amount: number; reason: string }[];
  adjustmentChanges: {
    action: string;
    oldAmount: number;
    newAmount: number | null;
    reason: string;
    actorName: string | null;
  }[];
  snapshot: { total: number; adjustments: { amount: number }[] } | null;
}

describe('Adjustment edits and deletes (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let savedFormula: Awaited<ReturnType<RateFormulaService['read']>>;
  let admin: ReturnType<typeof as>;

  /** A creator under the marker with one contract that ended yesterday, signed in. */
  async function creator(name: string) {
    const user = await prisma.users.create({
      data: { email: `${MARKER}-${name.toLowerCase()}@example.com` },
    });
    const made = await prisma.creators.create({
      data: {
        user_id: user.id,
        first_name: `${MARKER} ${name}`,
        contracts: {
          create: {
            start_date: day(-60),
            end_date: day(-1),
            contract_type: 'regular',
            days_between: 14,
            content_quota: 1,
            fixed_rate: 1_000_000,
          },
        },
      },
      select: { id: true, contracts: { select: { id: true } } },
    });
    const cookie = await signIn(app, {
      userId: user.id,
      role: 'creator',
      creatorId: made.id,
    });
    return {
      creatorId: made.id,
      contractId: made.contracts[0].id,
      client: as(app, cookie),
      cookie,
    };
  }

  async function addAdjustment(contractId: string, amount: number) {
    const res = await admin
      .post(`/invoices/${contractId}/adjustments`)
      .send({ amount, reason: 'Ongkos kirim produk' })
      .expect(201);
    return res.body.id as string;
  }

  async function finalize(contractId: string) {
    await admin
      .post(`/invoices/${contractId}/finalize`)
      .send({ acceptPendingBonus: true })
      .expect(201);
  }

  async function detail(creatorId: string, contractId: string) {
    const res = await admin
      .get(`/invoices/${creatorId}`)
      .query({ contract: contractId })
      .expect(200);
    return res.body as Detail;
  }

  async function creatorsInvoice(
    client: ReturnType<typeof as>,
    contractId: string,
  ) {
    const res = await client.get('/me/invoices').expect(200);
    return (res.body.items as (Detail & { contract: { id: string } })[]).find(
      (item) => item.contract.id === contractId,
    )!;
  }

  const edit = (contractId: string, id: string, amount: number) =>
    admin
      .patch(`/invoices/${contractId}/adjustments/${id}`)
      .send({ amount, reason: 'Salah input nominal' });

  const remove = (contractId: string, id: string) =>
    admin.delete(`/invoices/${contractId}/adjustments/${id}`);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);

    admin = as(app, await signInAsAdmin(app, prisma, MARKER));
    savedFormula = await app.get(RateFormulaService).read();
    await admin.put('/rate-formula').send(FORMULA).expect(200);
  });

  afterAll(async () => {
    if (savedFormula?.configured) {
      const { configured: _, updatedAt: __, ...formula } = savedFormula;
      await app
        .get(RateFormulaService)
        .replace(
          formula as Parameters<RateFormulaService['replace']>[0],
          undefined,
        );
    } else {
      await prisma.$executeRaw`delete from performance_bonus_tiers`;
      await prisma.$executeRaw`delete from performance_bonus_metrics`;
      await prisma.$executeRaw`delete from rate_formula`;
    }
    await prisma.creators.deleteMany({
      where: { first_name: { startsWith: MARKER } },
    });
    await prisma.users.deleteMany({
      where: { email: { startsWith: MARKER } },
    });
    await app.close();
  });

  describe('accepts', () => {
    // AC 6, 8, 9: on a running invoice the total follows at once, and each change is kept.
    it('an edit then a delete on a running invoice, each kept with who, why and both amounts', async () => {
      const { creatorId, contractId } = await creator('Running');
      const id = await addAdjustment(contractId, 200_000);
      const before = await detail(creatorId, contractId);

      const edited = await edit(contractId, id, -150_000).expect(200);
      expect(edited.body).toMatchObject({
        version: before.version + 1,
        adjustment: { id, amount: -150_000, reason: 'Salah input nominal' },
        snapshot: null,
      });
      const afterEdit = await detail(creatorId, contractId);
      expect(afterEdit.total).toBe(before.total - 350_000);

      const deleted = await remove(contractId, id).expect(200);
      expect(deleted.body).toMatchObject({
        version: before.version + 2,
        adjustment: null,
      });

      const after = await detail(creatorId, contractId);
      expect(after.adjustments).toEqual([]);
      expect(after.total).toBe(before.total - 200_000);
      expect(after.version).toBe(before.version + 2);
      expect(after.adjustmentChanges).toEqual([
        expect.objectContaining({
          action: 'updated',
          oldAmount: 200_000,
          newAmount: -150_000,
          reason: 'Salah input nominal',
          actorName: expect.any(String),
        }),
        expect.objectContaining({
          action: 'deleted',
          oldAmount: -150_000,
          newAmount: null,
          // What the deleted adjustment was for.
          reason: 'Salah input nominal',
        }),
      ]);

      // PBI-23: both changes reach Log Aktivitas, written with the change itself.
      const invoice = await prisma.invoices.findUniqueOrThrow({
        where: { contract_id: contractId },
        select: { id: true },
      });
      const logged = await prisma.audit_logs.findMany({
        where: {
          target_id: invoice.id,
          action: { startsWith: 'invoice_adjustment_' },
        },
        orderBy: { occurred_at: 'asc' },
        select: { action: true, actor_role: true },
      });
      expect(logged.map(({ action }) => action)).toEqual([
        'invoice_adjustment_updated',
        'invoice_adjustment_deleted',
      ]);
    });

    // AC 6, 9: on a Final invoice the frozen total moves too; the creator reads the change without
    // the Admin behind it (OWASP A01:2025).
    it('an edit on a Final invoice, moving the frozen total the creator reads', async () => {
      const { creatorId, contractId, client } = await creator('Final');
      const id = await addAdjustment(contractId, 50_000);
      await finalize(contractId);
      const frozen = (await detail(creatorId, contractId)).snapshot!.total;

      const res = await edit(contractId, id, -20_000).expect(200);
      expect(res.body.snapshot).toMatchObject({
        total: frozen - 70_000,
        adjustments: [expect.objectContaining({ id, amount: -20_000 })],
      });

      const seen = await creatorsInvoice(client, contractId);
      expect(seen.snapshot!.total).toBe(frozen - 70_000);
      expect(seen.adjustmentChanges).toEqual([
        expect.objectContaining({
          action: 'updated',
          oldAmount: 50_000,
          newAmount: -20_000,
          actorName: null,
        }),
      ]);
    });

    // AC 11: an acknowledgement of the version read; once the Admin moves it, the creator is told
    // to look again, and the fresh version is accepted.
    it('a stale acknowledgement refused, then the fresh one accepted', async () => {
      const { contractId, client } = await creator('Stale');
      const id = await addAdjustment(contractId, 50_000);
      await finalize(contractId);
      const read = await readVersion(client, contractId);

      await edit(contractId, id, 75_000).expect(200);
      const stale = await client
        .post(`/me/invoices/${contractId}/acknowledge`)
        .send({ version: read })
        .expect(409);

      expect(stale.body).toEqual({
        code: 'INVOICE_CHANGED',
        message: 'Invoice baru saja diubah Admin. Cek lagi sebelum konfirmasi.',
      });
      // Refused before anything was issued.
      expect(
        await prisma.invoices.findUniqueOrThrow({
          where: { contract_id: contractId },
          select: { status: true, invoice_number: true },
        }),
      ).toEqual({ status: 'finalized', invoice_number: null });

      await client
        .post(`/me/invoices/${contractId}/acknowledge`)
        .send({ version: await readVersion(client, contractId) })
        .expect(201);
    });
  });

  describe('refuses', () => {
    // AC 7: once acknowledged the amount is the creator's; nothing changes it.
    it('an edit or delete after the creator acknowledged, changing nothing', async () => {
      const { creatorId, contractId, client } = await creator('Acked');
      const id = await addAdjustment(contractId, 50_000);
      await finalize(contractId);
      await client
        .post(`/me/invoices/${contractId}/acknowledge`)
        .send({ version: await readVersion(client, contractId) })
        .expect(201);
      const before = await detail(creatorId, contractId);

      const answers = [
        await edit(contractId, id, 10_000),
        await remove(contractId, id),
      ];

      expect(answers.map(({ status }) => status)).toEqual([409, 409]);
      expect(answers.map(({ body }) => body.code)).toEqual([
        'INVOICE_ALREADY_ACKNOWLEDGED',
        'INVOICE_ALREADY_ACKNOWLEDGED',
      ]);
      expect(await detail(creatorId, contractId)).toEqual(before);
    });

    // OWASP A01:2025: an adjustment is found only within the contract the path names.
    it("another contract's adjustment, as not found, changing nothing", async () => {
      const owner = await creator('Owner');
      const other = await creator('Other');
      const id = await addAdjustment(owner.contractId, 50_000);
      const before = await detail(owner.creatorId, owner.contractId);

      const answers = [
        await edit(other.contractId, id, 1),
        await remove(other.contractId, id),
      ];

      expect(answers.map(({ status }) => status)).toEqual([404, 404]);
      expect(answers[0].body).toEqual({
        code: 'ADJUSTMENT_NOT_FOUND',
        message: 'Penyesuaian tidak ditemukan',
      });
      expect(await detail(owner.creatorId, owner.contractId)).toEqual(before);
    });

    // OWASP A01:2025: the creator, with their own cookie, on their own invoice.
    it("the creator on the Admin's routes", async () => {
      const { contractId, client } = await creator('Creator');
      const id = await addAdjustment(contractId, 50_000);

      const answers = [
        await client
          .patch(`/invoices/${contractId}/adjustments/${id}`)
          .send({ amount: 1, reason: 'Diubah creator' }),
        await client.delete(`/invoices/${contractId}/adjustments/${id}`),
      ];

      expect(answers.map(({ status }) => status)).toEqual([403, 403]);
    });

    // OWASP A01:2025: a change sent from another site is refused before it is read.
    it('an edit without the browser’s own origin', async () => {
      const { contractId } = await creator('Origin');
      const id = await addAdjustment(contractId, 50_000);
      const adminCookie = await signInAsAdmin(app, prisma, `${MARKER}-origin`);

      await request(app.getHttpServer())
        .patch(`/invoices/${contractId}/adjustments/${id}`)
        .set('Cookie', adminCookie)
        .set('Origin', 'https://evil.example')
        .send({ amount: 1, reason: 'Dari situs lain' })
        .expect(403);
    });

    // OWASP A05:2025, A08:2025: only a UUID reaches the query, and only an amount and a reason
    // reach the row.
    it.each([
      [
        'an id that is not a UUID',
        'not-a-uuid',
        { amount: 1, reason: 'x' },
        400,
      ],
      [
        'fields the server decides',
        null,
        { amount: 1, reason: 'Salah', actor_user_id: 'someone-else' },
        422,
      ],
      ['a zero amount', null, { amount: 0, reason: 'Nol' }, 422],
      ['a blank reason', null, { amount: 1, reason: '   ' }, 422],
    ] as const)('%s', async (_case, badId, body, status) => {
      const { contractId } = await creator(
        `Invalid-${_case.replace(/\W+/g, '-')}`,
      );
      const id = badId ?? (await addAdjustment(contractId, 50_000));

      await admin
        .patch(`/invoices/${contractId}/adjustments/${id}`)
        .send(body)
        .expect(status);
    });
  });

  // OWASP A06:2025 (Insecure Design): changes racing on one invoice serialize on the contract's
  // row lock and its version, so none is lost and none is acknowledged unseen.
  describe('edge:', () => {
    it('two edits at once both land, one after the other, each moving the version', async () => {
      const { creatorId, contractId } = await creator('Twice');
      const id = await addAdjustment(contractId, 50_000);
      const before = await detail(creatorId, contractId);

      const answers = await Promise.all([
        edit(contractId, id, 60_000),
        edit(contractId, id, 70_000),
      ]);

      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
      expect(answers.map(({ body }) => body.version).sort()).toEqual([
        before.version + 1,
        before.version + 2,
      ]);
      const after = await detail(creatorId, contractId);
      expect(after.version).toBe(before.version + 2);
      expect(after.adjustmentChanges).toHaveLength(2);
      // The later change starts from what the earlier one left.
      const [first, second] = after.adjustmentChanges;
      expect(first.oldAmount).toBe(50_000);
      expect(second.oldAmount).toBe(first.newAmount);
      expect(after.adjustments[0].amount).toBe(second.newAmount);
    });

    it('an edit racing the acknowledgement: exactly one lands, and what is acknowledged is what was read', async () => {
      const { creatorId, contractId, client } = await creator('Race');
      const id = await addAdjustment(contractId, 50_000);
      await finalize(contractId);
      const read = await readVersion(client, contractId);
      const readTotal = (await creatorsInvoice(client, contractId)).snapshot!
        .total;

      const [edited, acked] = await Promise.all([
        edit(contractId, id, 90_000),
        client
          .post(`/me/invoices/${contractId}/acknowledge`)
          .send({ version: read }),
      ]);

      const after = await detail(creatorId, contractId);
      if (acked.status === 201) {
        expect(edited.status).toBe(409);
        expect(edited.body.code).toBe('INVOICE_ALREADY_ACKNOWLEDGED');
        expect(after.snapshot!.total).toBe(readTotal);
        expect(after.version).toBe(read);
      } else {
        expect(acked.status).toBe(409);
        expect(acked.body.code).toBe('INVOICE_CHANGED');
        expect(edited.status).toBe(200);
        expect(after.version).toBe(read + 1);
      }
    });
  });
});
