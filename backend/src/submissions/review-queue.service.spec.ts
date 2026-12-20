import {
  ReviewQueueService,
  type QueueRow,
  type ReviewQueueClient,
} from './review-queue.service.js';
import { monitored } from '../monitoring/security-events.js';

vi.mock('../monitoring/security-events.js', () => ({
  monitored: vi.fn(
    (_name: string, _attributes: unknown, work: () => Promise<unknown>) =>
      work(),
  ),
}));

const TODAY = new Date('2026-10-10T15:30:00.000Z');
const PAGE = { page: 1, pageSize: 10 };

let seq = 0;

function row(overrides: {
  /** How many drafts the creator has handed in for this content; 1 is a first hand-in. */
  handIns?: number;
  type?: 'evergreen' | 'specific';
  name?: string;
  deadline?: string;
  creator?: {
    first_name: string;
    middle_name: string | null;
    last_name: string | null;
  };
  submissions?: { id: string; created_at: Date }[];
}): QueueRow {
  seq += 1;
  return {
    id: `content-${seq}`,
    name: overrides.name ?? `Konten ${seq}`,
    type: overrides.type ?? 'specific',
    deadline: new Date(`${overrides.deadline ?? '2026-10-20'}T00:00:00.000Z`),
    status: 'draft_review',
    contracts: {
      creators: overrides.creator ?? {
        first_name: 'Dina',
        middle_name: null,
        last_name: 'Putri',
      },
    },
    submissions: overrides.submissions ?? [
      { id: `sub-${seq}`, created_at: new Date('2026-10-01T08:00:00.000Z') },
    ],
    _count: { submissions: overrides.handIns ?? 1 },
  };
}

function stub(rows: QueueRow[]) {
  const client = {
    contents: { findMany: vi.fn().mockResolvedValue(rows) },
  } satisfies ReviewQueueClient;
  return { client, service: new ReviewQueueService(client) };
}

describe('ReviewQueueService.list', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('reads only drafts waiting for a decision, with their latest hand-in ordered like approve', async () => {
    const { client, service } = stub([]);

    await service.list(PAGE, TODAY, {});

    expect(client.contents.findMany).toHaveBeenCalledWith({
      where: {
        status: { in: ['draft_review'] },
        submissions: { some: {} },
      },
      select: {
        id: true,
        name: true,
        type: true,
        deadline: true,
        status: true,
        contracts: {
          select: {
            creators: {
              select: { first_name: true, middle_name: true, last_name: true },
            },
          },
        },
        submissions: {
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { id: true, created_at: true },
        },
        _count: { select: { submissions: true } },
      },
    });
  });

  it('answers each row with the latest submission id, the content id the panel opens by, the full creator name and the deadline as a calendar day', async () => {
    const { service } = stub([
      row({
        handIns: 3,
        type: 'evergreen',
        name: 'Evg_1_Dina_20102026',
        deadline: '2026-10-20',
        creator: { first_name: 'Dina', middle_name: 'Ayu', last_name: 'Putri' },
        submissions: [
          { id: 'latest', created_at: new Date('2026-10-05T08:00:00.000Z') },
        ],
      }),
    ]);

    const result = await service.list(PAGE, TODAY, {});

    expect(result).toEqual({
      items: [
        {
          submissionId: 'latest',
          contentId: 'content-1',
          creatorName: 'Dina Ayu Putri',
          contentName: 'Evg_1_Dina_20102026',
          type: 'evergreen',
          deadline: '2026-10-20',
          status: 'draft_review',
          revisionCount: 2,
        },
      ],
      page: 1,
      pageSize: 10,
      total: 1,
      totalPages: 1,
    });
  });

  it('leaves missing name parts out of the creator name', async () => {
    const { service } = stub([
      row({
        creator: { first_name: 'Budi', middle_name: null, last_name: null },
      }),
    ]);

    const { items } = await service.list(PAGE, TODAY, {});

    expect(items[0].creatorName).toBe('Budi');
  });

  it('skips a content that somehow has no hand-in instead of failing the whole page', async () => {
    const { service } = stub([
      row({ submissions: [] }),
      row({ name: 'Ada draft' }),
    ]);

    const result = await service.list(PAGE, TODAY, {});

    expect(result.items.map((item) => item.contentName)).toEqual(['Ada draft']);
    expect(result.total).toBe(1);
  });

  it('puts resubmitted drafts first, then the nearest deadline', async () => {
    const { service } = stub([
      row({ name: 'review late', deadline: '2026-10-25' }),
      row({ name: 'review soon', deadline: '2026-10-12' }),
      row({ name: 'resubmit late', handIns: 2, deadline: '2026-11-30' }),
    ]);

    const { items } = await service.list(PAGE, TODAY, {});

    expect(items.map((item) => item.contentName)).toEqual([
      'resubmit late',
      'review soon',
      'review late',
    ]);
  });

  describe('filters', () => {
    it('counts a first hand-in as no revision and every later one as a revision', async () => {
      const { service } = stub([
        row({ name: 'first', handIns: 1, deadline: '2026-10-11' }),
        row({ name: 'second', handIns: 2, deadline: '2026-10-12' }),
      ]);

      const { items } = await service.list(PAGE, TODAY, {});

      expect(
        items.map((item) => [item.contentName, item.revisionCount]),
      ).toEqual([
        ['second', 1],
        ['first', 0],
      ]);
    });

    it('keeps only resubmits when asked for them, and counts only those', async () => {
      const { service } = stub([
        row({ name: 'first', handIns: 1 }),
        row({ name: 'second', handIns: 2 }),
        row({ name: 'fourth', handIns: 4 }),
      ]);

      const result = await service.list(PAGE, TODAY, { resubmitted: true });

      expect(result.items.map((item) => item.contentName).sort()).toEqual([
        'fourth',
        'second',
      ]);
      expect(result.total).toBe(2);
    });

    it('keeps only first hand-ins when resubmits are excluded', async () => {
      const { service } = stub([
        row({ name: 'first', handIns: 1 }),
        row({ name: 'second', handIns: 2 }),
      ]);

      const result = await service.list(PAGE, TODAY, { resubmitted: false });

      expect(result.items.map((item) => item.contentName)).toEqual(['first']);
      expect(result.total).toBe(1);
    });

    it('reads the same statuses whichever hand-in is asked for', async () => {
      const { client, service } = stub([]);

      await service.list(PAGE, TODAY, { resubmitted: true });

      expect(client.contents.findMany.mock.calls[0][0].where.status).toEqual({
        in: ['draft_review'],
      });
    });

    it('filters by content type in the query', async () => {
      const { client, service } = stub([]);

      await service.list(PAGE, TODAY, { type: 'evergreen' });

      expect(client.contents.findMany.mock.calls[0][0].where.type).toBe(
        'evergreen',
      );
    });

    it('treats overdue as a deadline before today, counted in whole days', async () => {
      const { client, service } = stub([]);

      await service.list(PAGE, TODAY, { overdue: true });

      expect(client.contents.findMany.mock.calls[0][0].where.deadline).toEqual({
        lt: new Date('2026-10-10T00:00:00.000Z'),
      });
    });

    // Overdue means before today in Jakarta; at 04:00 WIB UTC is still on the previous day.
    it('counts overdue from the Jakarta date, not the UTC one', async () => {
      const { client, service } = stub([]);

      await service.list(PAGE, new Date('2026-10-09T21:00:00Z'), {
        overdue: true,
      });

      expect(client.contents.findMany.mock.calls[0][0].where.deadline).toEqual({
        lt: new Date('2026-10-10T00:00:00.000Z'),
      });
    });

    it('adds no type or deadline condition when those filters are off', async () => {
      const { client, service } = stub([]);

      await service.list(PAGE, TODAY, {});

      const { where } = client.contents.findMany.mock.calls[0][0];
      expect(where).not.toHaveProperty('type');
      expect(where).not.toHaveProperty('deadline');
    });

    it.each([
      ['the creator name', 'dina ayu'],
      ['the content name', 'UNBOXING'],
    ])('matches the search against %s, ignoring case', async (_, q) => {
      const { service } = stub([
        row({
          name: 'Unboxing Serum',
          creator: { first_name: 'Dina', middle_name: 'Ayu', last_name: 'Putri' },
        }),
        row({
          name: 'Tutorial',
          creator: { first_name: 'Budi', middle_name: null, last_name: 'Santoso' },
        }),
      ]);

      const result = await service.list(PAGE, TODAY, { q });

      expect(result.items.map((item) => item.contentName)).toEqual([
        'Unboxing Serum',
      ]);
      expect(result.total).toBe(1);
    });

    it('answers an empty first page when nothing matches the search', async () => {
      const { service } = stub([row({})]);

      const result = await service.list(PAGE, TODAY, { q: 'tidak ada' });

      expect(result).toEqual({
        items: [],
        page: 1,
        pageSize: 10,
        total: 0,
        totalPages: 1,
      });
    });
  });

  describe('paging', () => {
    function twelveDrafts(): QueueRow[] {
      return Array.from({ length: 12 }, (_, i) =>
        row({
          name: `Draft ${String(i + 1).padStart(2, '0')}`,
          deadline: `2026-10-${String(11 + i).padStart(2, '0')}`,
        }),
      );
    }

    it('serves ten rows on the first page and counts every page', async () => {
      const { service } = stub(twelveDrafts());

      const result = await service.list(PAGE, TODAY, {});

      expect(result.items).toHaveLength(10);
      expect(result.items[0].contentName).toBe('Draft 01');
      expect(result.total).toBe(12);
      expect(result.totalPages).toBe(2);
    });

    it('serves the remainder on the last page', async () => {
      const { service } = stub(twelveDrafts());

      const result = await service.list({ page: 2, pageSize: 10 }, TODAY, {});

      expect(result.items.map((item) => item.contentName)).toEqual([
        'Draft 11',
        'Draft 12',
      ]);
      expect(result.page).toBe(2);
    });

    it('answers an empty page past the end instead of an error', async () => {
      const { service } = stub(twelveDrafts());

      const result = await service.list({ page: 3, pageSize: 10 }, TODAY, {});

      expect(result.items).toEqual([]);
      expect(result.total).toBe(12);
      expect(result.totalPages).toBe(2);
    });

    it('fills exactly one page when the queue is a multiple of the page size', async () => {
      const { service } = stub(twelveDrafts().slice(0, 10));

      const result = await service.list(PAGE, TODAY, {});

      expect(result.totalPages).toBe(1);
    });
  });
});

// The review queue is filtered, sorted and paged in memory (see the service), so its time grows
// with the number of drafts waiting. One span per request shows that time in Sentry Performance,
// split by the filters used. The search text is a creator's name, so only whether one was given.
describe('ReviewQueueService.list in Sentry', () => {
  // Other suites in this file call the services too, so start from no recorded calls.
  beforeEach(() => vi.clearAllMocks());

  it('times the request as one review-queue.list span labelled by its filters', async () => {
    const { service } = stub([row({})]);

    const result = await service.list({ page: 2, pageSize: 10 }, TODAY, {
      q: 'Dina',
      type: 'evergreen',
      resubmitted: true,
      overdue: true,
    });

    expect(result.page).toBe(2);
    expect(monitored).toHaveBeenCalledExactlyOnceWith(
      'review-queue.list',
      {
        'queue.page': 2,
        'queue.searched': true,
        'queue.type': 'evergreen',
        'queue.resubmitted': 'true',
        'queue.overdue': true,
      },
      expect.any(Function),
    );
  });

  it('labels a request with no filters as all', async () => {
    const { service } = stub([]);

    await service.list(PAGE, TODAY, {});

    expect(vi.mocked(monitored).mock.calls[0][1]).toEqual({
      'queue.page': 1,
      'queue.searched': false,
      'queue.type': 'all',
      'queue.resubmitted': 'all',
      'queue.overdue': false,
    });
  });
});
