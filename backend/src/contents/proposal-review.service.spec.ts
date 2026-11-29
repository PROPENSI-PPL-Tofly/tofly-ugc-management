import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  ProposalReviewService,
  type ProposalNotifier,
  type ProposalReviewClient,
} from './proposal-review.service.js';

const ID = '11111111-1111-4111-8111-111111111111';
const CREATOR = '22222222-2222-4222-8222-222222222222';

interface Stored {
  status: string;
  name: string;
  deadline: Date;
  contracts: { creator_id: string; start_date: Date; end_date: Date };
}

/**
 * An in-memory contents table that honours the compare-and-set filters, so the tests can
 * prove what reaches the row rather than only which calls were made.
 */
function stubClient(stored: Stored | null, due?: string[]) {
  let row = stored ? { ...stored } : null;
  const events: unknown[] = [];
  const tables = {
    contents: {
      findUnique: vi.fn(async () => row),
      count: vi.fn(async () => due?.length ?? 0),
      updateMany: vi.fn(async ({ where, data }: Parameters<ProposalReviewClient['contents']['updateMany']>[0]) => {
        if ('id' in where) {
          if (!row || where.id !== ID || row.status !== where.status) return { count: 0 };
          row = { ...row, status: data.status };
          return { count: 1 };
        }
        return { count: 3 };
      }),
      updateManyAndReturn: vi.fn(async () => (due ? due.map((id) => ({ id })) : [])),
      deleteMany: vi.fn(async ({ where }: Parameters<ProposalReviewClient['contents']['deleteMany']>[0]) => {
        if (!row || where.id !== ID || row.status !== where.status) return { count: 0 };
        row = null;
        return { count: 1 };
      }),
    },
    content_events: {
      create: vi.fn(async ({ data }: Parameters<ProposalReviewClient['content_events']['create']>[0]) => {
        events.push(data);
        return {};
      }),
      createMany: vi.fn(async ({ data }: Parameters<ProposalReviewClient['content_events']['createMany']>[0]) => {
        events.push(...data);
        return { count: data.length };
      }),
    },
  };
  // The work runs against the same tables, as a transaction would see its own writes.
  const client: typeof tables & ProposalReviewClient = {
    ...tables,
    $transaction: (work) => work(client),
  };
  vi.spyOn(client, '$transaction');
  return { client, current: () => row, events: () => events };
}

function notifier() {
  return {
    proposalRejected: vi.fn<ProposalNotifier['proposalRejected']>().mockResolvedValue(),
    proposalApproved: vi.fn<ProposalNotifier['proposalApproved']>().mockResolvedValue(),
    proposalScheduled: vi.fn<ProposalNotifier['proposalScheduled']>().mockResolvedValue(),
  } satisfies ProposalNotifier;
}

const pending: Stored = {
  status: 'pending',
  name: 'Ide konten dari Intan',
  deadline: new Date('2026-12-26T00:00:00.000Z'),
  contracts: {
    creator_id: CREATOR,
    start_date: new Date('2026-10-01T00:00:00.000Z'),
    end_date: new Date('2026-12-31T00:00:00.000Z'),
  },
};

describe('ProposalReviewService.approve', () => {
  // PBI-38 AC 15: a proposal past the H-5 line cannot become a scheduled content.
  it('refuses a proposal past the H-5 line, and leaves it pending', async () => {
    const { client, current } = stubClient({
      ...pending,
      deadline: new Date('2026-12-27T00:00:00.000Z'),
    });

    const approving = new ProposalReviewService(client, notifier()).approve(ID);

    await expect(approving).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    await expect(approving).rejects.toMatchObject({
      response: {
        code: 'PROPOSAL_PAST_LATEST_DEADLINE',
        message: 'Deadline paling lambat 26 Des 2026 (H-5 akhir kontrak)',
      },
    });
    expect(current()?.status).toBe('pending');
    expect(client.contents.updateMany).not.toHaveBeenCalled();
  });

  // PBI-23 AC 22 (SCRUM-298): the H-5 line is H-N, drawn by the stored buffer.
  it('refuses a proposal past the line the stored buffer draws, naming H-N', async () => {
    const { client, current } = stubClient({
      ...pending,
      deadline: new Date('2026-12-23T00:00:00.000Z'),
    });
    const scheduling = { today: () => new Date(), bufferDays: async () => 9 };

    const approving = new ProposalReviewService(client, notifier(), scheduling).approve(ID);

    await expect(approving).rejects.toMatchObject({
      response: {
        code: 'PROPOSAL_PAST_LATEST_DEADLINE',
        message: 'Deadline paling lambat 22 Des 2026 (H-9 akhir kontrak)',
      },
    });
    expect(current()?.status).toBe('pending');
  });

  it('moves a pending proposal to scheduled, guarded on it still being pending', async () => {
    const { client, current } = stubClient(pending);

    await expect(new ProposalReviewService(client, notifier()).approve(ID)).resolves.toEqual({
      id: ID,
      status: 'scheduled',
    });

    expect(client.contents.updateMany).toHaveBeenCalledWith({
      where: { id: ID, status: 'pending' },
      data: { status: 'scheduled' },
    });
    expect(current()?.status).toBe('scheduled');
  });

  it('answers 404 for a content that does not exist', async () => {
    const { client } = stubClient(null);

    const approving = new ProposalReviewService(client, notifier()).approve(ID);

    await expect(approving).rejects.toBeInstanceOf(NotFoundException);
    await expect(approving).rejects.toMatchObject({
      response: { code: 'CONTENT_NOT_FOUND', message: 'Konten tidak ditemukan' },
    });
  });

  it.each(['scheduled', 'draft_review', 'link_submitted'])(
    'answers 409 for a content already past pending (%s), changing nothing',
    async (status) => {
      const { client, current } = stubClient({ ...pending, status });

      const approving = new ProposalReviewService(client, notifier()).approve(ID);

      await expect(approving).rejects.toBeInstanceOf(ConflictException);
      await expect(approving).rejects.toMatchObject({
        response: {
          code: 'PROPOSAL_NOT_PENDING',
          message: 'Pengajuan ini sudah tidak menunggu keputusan',
        },
      });
      expect(current()?.status).toBe(status);
    },
  );

  it('lets only the first of two approvals through (double click)', async () => {
    const { client } = stubClient(pending);
    const service = new ProposalReviewService(client, notifier());

    const [first, second] = await Promise.allSettled([service.approve(ID), service.approve(ID)]);

    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
    expect((second as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
  });
});

describe('ProposalReviewService.approve, its history', () => {
  const ADMIN = '33333333-3333-4333-8333-333333333333';

  it('records Proposal Approved by the admin, in the same transaction as the status change', async () => {
    const { client, events } = stubClient(pending);

    await new ProposalReviewService(client, notifier()).approve(ID, ADMIN);

    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(events()).toEqual([
      {
        content_id: ID,
        event_type: 'Proposal Approved',
        actor_name: 'Admin',
        actor_role: 'admin',
        actor_user_id: ADMIN,
        occurred_at: expect.any(Date),
        event_data: {},
      },
    ]);
    expect(client.contents.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      client.content_events.create.mock.invocationCallOrder[0],
    );
  });

  it('records nothing when the approval is refused', async () => {
    const { client, events } = stubClient({ ...pending, status: 'scheduled' });

    await expect(
      new ProposalReviewService(client, notifier()).approve(ID, ADMIN),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(events()).toEqual([]);
  });

  it('records the step with no account behind it when no admin is signed in (the local stand-in)', async () => {
    const { client, events } = stubClient(pending);

    await new ProposalReviewService(client, notifier()).approve(ID);

    expect(events()).toEqual([expect.objectContaining({ actor_user_id: null })]);
  });

  it('never records the H-1 promotion as an approval: nobody approved it', async () => {
    const { client, events } = stubClient(pending, [ID]);

    await new ProposalReviewService(client, notifier()).scheduleDue(
      new Date('2026-10-10T05:00:00.000Z'),
    );

    expect(events()).not.toContainEqual(
      expect.objectContaining({ event_type: 'Proposal Approved' }),
    );
  });
});

describe('ProposalReviewService.reject', () => {
  it('removes the pending proposal and tells its creator why', async () => {
    const { client, current } = stubClient(pending);
    const notify = notifier();

    await expect(
      new ProposalReviewService(client, notify).reject(ID, { reason: 'Kurang relevan.' }),
    ).resolves.toEqual({ id: ID, removed: true });

    expect(client.contents.deleteMany).toHaveBeenCalledWith({
      where: { id: ID, status: 'pending' },
    });
    expect(current()).toBeNull();
    expect(notify.proposalRejected).toHaveBeenCalledWith({
      creatorId: CREATOR,
      contentId: ID,
      contentName: 'Ide konten dari Intan',
      reason: 'Kurang relevan.',
    });
  });

  // PBI-11 (11.1, AC 9): the email is tried before the answer, after the removal is saved; the
  // helper never throws, so the answer waits at most its 10 seconds.
  it('answers only once the creator email has been tried', async () => {
    const { client } = stubClient(pending);
    const notify = notifier();
    let release!: () => void;
    notify.proposalRejected.mockReturnValue(new Promise<void>((resolve) => (release = resolve)));
    let answered = false;

    const answering = new ProposalReviewService(client, notify)
      .reject(ID, { reason: null })
      .then(() => (answered = true));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(client.contents.deleteMany).toHaveBeenCalled();
    expect(answered).toBe(false);
    release();
    await answering;
    expect(answered).toBe(true);
  });

  it('removes it without a reason too, since the reason is optional', async () => {
    const { client } = stubClient(pending);
    const notify = notifier();

    await new ProposalReviewService(client, notify).reject(ID, { reason: null });

    expect(notify.proposalRejected).toHaveBeenCalledWith(
      expect.objectContaining({ reason: null }),
    );
  });

  it('answers 404 for a content that does not exist, telling nobody', async () => {
    const { client } = stubClient(null);
    const notify = notifier();

    await expect(
      new ProposalReviewService(client, notify).reject(ID, { reason: null }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(client.contents.deleteMany).not.toHaveBeenCalled();
    expect(notify.proposalRejected).not.toHaveBeenCalled();
  });

  it('never removes committed work: a scheduled content answers 409 and stays', async () => {
    const { client, current } = stubClient({ ...pending, status: 'scheduled' });
    const notify = notifier();

    await expect(
      new ProposalReviewService(client, notify).reject(ID, { reason: null }),
    ).rejects.toMatchObject({ response: { code: 'PROPOSAL_NOT_PENDING' } });
    expect(client.contents.deleteMany).not.toHaveBeenCalled();
    expect(current()?.status).toBe('scheduled');
    expect(notify.proposalRejected).not.toHaveBeenCalled();
  });

  it('answers 409 when the proposal was decided between the read and the removal', async () => {
    const { client } = stubClient(pending);
    // Approved by another admin (or promoted at H-1) right after this one read it.
    client.contents.deleteMany.mockResolvedValueOnce({ count: 0 });
    const notify = notifier();

    await expect(
      new ProposalReviewService(client, notify).reject(ID, { reason: null }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(notify.proposalRejected).not.toHaveBeenCalled();
  });
});

describe('ProposalReviewService.scheduleDue', () => {
  const NOW = new Date('2026-10-10T05:00:00.000Z');
  const OTHER = '44444444-4444-4444-8444-444444444444';

  // PBI-37 AC 7: one an early end closed takes no more work, so it is named out of both reads.
  it('promotes every open pending proposal due within H-1 in one statement and answers how many', async () => {
    const { client } = stubClient(pending, [ID, OTHER]);

    await expect(new ProposalReviewService(client, notifier()).scheduleDue(NOW)).resolves.toBe(2);

    expect(client.contents.updateManyAndReturn).toHaveBeenCalledWith({
      where: { status: 'pending', closed_at: null, deadline: { lte: new Date('2026-10-11T00:00:00.000Z') } },
      data: { status: 'scheduled' },
      select: { id: true },
    });
  });

  it('records why each one became scheduled: by the system at H-1, with no account behind it', async () => {
    const { client, events } = stubClient(pending, [ID, OTHER]);

    await new ProposalReviewService(client, notifier()).scheduleDue(NOW);

    const step = (contentId: string) => ({
      content_id: contentId,
      event_type: 'Auto Scheduled',
      actor_name: 'Sistem',
      actor_role: 'system',
      actor_user_id: null,
      occurred_at: NOW,
      event_data: {},
    });
    expect(events()).toEqual([step(ID), step(OTHER)]);
    expect(client.$transaction).toHaveBeenCalledTimes(1);
  });

  it('writes nothing to the history when nothing was due, the common case on every request', async () => {
    const { client } = stubClient(pending, []);

    await expect(new ProposalReviewService(client, notifier()).scheduleDue(NOW)).resolves.toBe(0);

    expect(client.content_events.createMany).not.toHaveBeenCalled();
  });

  it('opens no transaction when nothing is due, so a read holds no connection for it', async () => {
    const { client } = stubClient(pending, []);

    await new ProposalReviewService(client, notifier()).scheduleDue(NOW);

    expect(client.contents.count).toHaveBeenCalledWith({
      where: { status: 'pending', closed_at: null, deadline: { lte: new Date('2026-10-11T00:00:00.000Z') } },
    });
    expect(client.$transaction).not.toHaveBeenCalled();
    expect(client.contents.updateManyAndReturn).not.toHaveBeenCalled();
  });

  it('answers 0 when a simultaneous request promoted what the count saw', async () => {
    const { client } = stubClient(pending, []);
    vi.mocked(client.contents.count).mockResolvedValue(1);

    await expect(new ProposalReviewService(client, notifier()).scheduleDue(NOW)).resolves.toBe(0);

    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(client.content_events.createMany).not.toHaveBeenCalled();
  });
});

// PBI-11 (11.2, AC 1): an approved proposal, or one the system scheduled at H-1, emails its creator.
describe('ProposalReviewService, the creator email', () => {
  it('tells the creator once the approval is saved', async () => {
    const { client, current } = stubClient(pending);
    const notify = notifier();
    notify.proposalApproved.mockImplementation(async () => {
      expect(current()?.status).toBe('scheduled');
    });

    await new ProposalReviewService(client, notify).approve(ID);

    expect(notify.proposalApproved).toHaveBeenCalledExactlyOnceWith({ contentId: ID });
  });

  it('tells nobody when the proposal was already decided', async () => {
    const { client } = stubClient({ ...pending, status: 'scheduled' });
    const notify = notifier();

    await expect(new ProposalReviewService(client, notify).approve(ID)).rejects.toThrow();
    expect(notify.proposalApproved).not.toHaveBeenCalled();
  });

  it('tells each creator whose proposal the system scheduled at H-1, after it is saved', async () => {
    const OTHER = '44444444-4444-4444-8444-444444444444';
    const { client } = stubClient(pending, [ID, OTHER]);
    const notify = notifier();

    await new ProposalReviewService(client, notify).scheduleDue(new Date('2026-10-10T05:00:00.000Z'));

    expect(notify.proposalScheduled.mock.calls).toEqual([[{ contentId: ID }], [{ contentId: OTHER }]]);
  });

  it('tells nobody when nothing was due', async () => {
    const { client } = stubClient(pending);
    const notify = notifier();

    await new ProposalReviewService(client, notify).scheduleDue(new Date('2026-10-10T05:00:00.000Z'));

    expect(notify.proposalScheduled).not.toHaveBeenCalled();
  });
});
