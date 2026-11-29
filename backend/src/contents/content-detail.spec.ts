import { describe, expect, it } from 'vitest';
import {
  buildEvents,
  toContentDetail,
  waitingOnFor,
  type ContentDetailRow,
} from './content-detail.js';

const DEADLINE = new Date('2026-09-30T00:00:00.000Z');

/** Midday in Jakarta on the given day, so the day is the same on either side of UTC. */
function on(day: string): Date {
  return new Date(`${day}T05:00:00.000Z`);
}

/** One stored link, as content-detail.service selects it. */
function linkRow(
  platform: 'instagram' | 'tiktok' | null,
  url: string,
  day: string,
): ContentDetailRow['content_links'][number] {
  return {
    platform,
    url,
    submitted_at: new Date(`${day}T00:00:00.000Z`),
    views: null,
    likes: null,
    comments: null,
    shares: null,
    data_state: 'waiting',
    last_synced_at: null,
    manual_at: null,
  };
}

/** A link no sync or admin has measured yet, its creator's account not connected. */
const UNMEASURED = {
  views: null,
  likes: null,
  comments: null,
  shares: null,
  state: 'not_connected',
  lastSyncedAt: null,
  manualAt: null,
  manualBy: null,
};

function row(overrides: Partial<ContentDetailRow> = {}): ContentDetailRow {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    name: 'Evg_Test 1',
    type: 'evergreen',
    brief: '',
    deadline: DEADLINE,
    status: 'scheduled',
    closed_at: null,
    content_links: [],
    video_submitted_at: null,
    approval_bypassed: false,
    created_at: new Date('2026-09-01T03:00:00.000Z'),
    updated_at: new Date('2026-09-01T03:00:00.000Z'),
    contracts: {
      start_date: new Date('2026-09-01T00:00:00.000Z'),
      end_date: new Date('2026-11-30T00:00:00.000Z'),
      invoice: { status: 'running' },
      creators: {
        first_name: 'Rangga',
        middle_name: null,
        last_name: 'Pratama',
        social_accounts: [],
      },
    },
    submissions: [],
    content_events: [],
    ...overrides,
  };
}

/** One stored history row, as content-detail.service selects it. */
function stored(
  id: string,
  event_type: string,
  occurred_at: string,
  overrides: Partial<ContentDetailRow['content_events'][number]> = {},
): ContentDetailRow['content_events'][number] {
  return {
    id,
    event_type,
    actor_name: 'Rangga Pratama',
    actor_role: 'creator',
    occurred_at: new Date(occurred_at),
    event_data: {},
    ...overrides,
  };
}

function submission(
  overrides: Partial<ContentDetailRow['submissions'][number]> = {},
) {
  return {
    id: '22222222-2222-2222-2222-222222222222',
    link: 'https://drive.google.com/draft-v1',
    created_at: new Date('2026-09-10T10:00:00.000Z'),
    updated_at: new Date('2026-09-11T08:00:00.000Z'),
    revision_notes: null,
    revision_notes_html: null,
    revision_note_images: [],
    creator_notes: null,
    ...overrides,
  };
}

describe('waitingOnFor', () => {
  it.each([
    ['pending', 'admin'],
    ['draft_review', 'admin'],
    ['scheduled', 'creator'],
    ['draft_revision', 'creator'],
    ['draft_approved', 'creator'],
    ['link_submitted', null],
  ] as const)('answers %s as %s', (status, expected) => {
    expect(waitingOnFor(status)).toBe(expected);
  });
});

describe('buildEvents', () => {
  it('starts a never-touched content with one scheduled event', () => {
    const events = buildEvents(row());

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'scheduled',
      at: '2026-09-01T03:00:00.000Z',
      actor: { name: null, role: 'admin' },
    });
  });

  it('numbers drafts from the oldest hand-in and lists the newest event first', () => {
    const events = buildEvents(
      row({
        submissions: [
          submission({
            id: 'aaaaaaaa-0000-0000-0000-000000000001',
            created_at: new Date('2026-09-10T10:00:00.000Z'),
          }),
          submission({
            id: 'aaaaaaaa-0000-0000-0000-000000000002',
            link: 'https://drive.google.com/draft-v2',
            created_at: new Date('2026-09-14T10:00:00.000Z'),
          }),
        ],
      }),
    );

    const drafts = events.filter((event) => event.type === 'draft_submitted');
    expect(drafts.map((event) => event.payload?.version)).toEqual([2, 1]);
    expect(drafts.at(1)?.payload).toEqual({
      version: 1,
      link: 'https://drive.google.com/draft-v1',
    });
    expect(events.at(0)?.type).toBe('draft_submitted');
    expect(events.at(0)?.payload).toEqual({
      version: 2,
      link: 'https://drive.google.com/draft-v2',
    });
  });

  it('records a revision request on the submission the admin annotated', () => {
    const events = buildEvents(
      row({
        status: 'draft_revision',
        submissions: [
          submission({
            revision_notes: 'Durasi lewat 30 detik, mohon dipangkas.',
          }),
        ],
      }),
    );

    const revision = events.find(
      (event) => event.type === 'revision_requested',
    );
    expect(revision).toMatchObject({
      at: '2026-09-11T08:00:00.000Z',
      actor: { role: 'admin' },
      payload: { note: 'Durasi lewat 30 detik, mohon dipangkas.' },
    });
  });

  it('carries the note as rich text with its screenshots on the revision step (AC 8)', () => {
    const events = buildEvents(
      row({
        status: 'draft_revision',
        submissions: [
          submission({
            revision_notes: 'Durasi lewat 30 detik.',
            revision_notes_html: '<p>Durasi <strong>lewat</strong> 30 detik.</p>',
            revision_note_images: [
              {
                id: '33333333-3333-4333-8333-333333333333',
                content_type: 'image/png',
              },
            ],
          }),
        ],
      }),
    );

    const revision = events.find(
      (event) => event.type === 'revision_requested',
    );
    expect(revision).toMatchObject({
      payload: {
        note: 'Durasi lewat 30 detik.',
        noteHtml: '<p>Durasi <strong>lewat</strong> 30 detik.</p>',
        images: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            url: '/api/revision-note-images/33333333-3333-4333-8333-333333333333',
            contentType: 'image/png',
          },
        ],
      },
    });
  });

  it('shows a note written before rich text exactly as before (AC 9)', () => {
    const events = buildEvents(
      row({
        status: 'draft_revision',
        submissions: [
          submission({ revision_notes: 'Durasi lewat 30 detik.' }),
        ],
      }),
    );

    const revision = events.find(
      (event) => event.type === 'revision_requested',
    );
    expect(revision?.payload).toEqual({ note: 'Durasi lewat 30 detik.' });
  });

  it('reads a stored revision step as it was sent, note and screenshots (AC 8)', () => {
    const detail = toContentDetail(
      row({
        status: 'draft_revision',
        content_events: [
          stored('event-1', 'Revision Requested', '2026-09-11T08:00:00.000Z', {
            actor_role: 'admin',
            event_data: {
              revision_note: 'Durasi lewat 30 detik.',
              revision_note_html: '<p>Durasi <strong>lewat</strong> 30 detik.</p>',
              images: [
                {
                  id: '33333333-3333-4333-8333-333333333333',
                  content_type: 'image/webp',
                },
              ],
            },
          }),
        ],
      }),
      on('2026-09-11'),
    );

    expect(detail.events[0].payload).toEqual({
      note: 'Durasi lewat 30 detik.',
      noteHtml: '<p>Durasi <strong>lewat</strong> 30 detik.</p>',
      images: [
        {
          id: '33333333-3333-4333-8333-333333333333',
          url: '/api/revision-note-images/33333333-3333-4333-8333-333333333333',
          contentType: 'image/webp',
        },
      ],
    });
  });

  it('reads a stored revision step from before rich text exactly as before (AC 9)', () => {
    const detail = toContentDetail(
      row({
        status: 'draft_revision',
        content_events: [
          stored('event-1', 'Revision Requested', '2026-09-11T08:00:00.000Z', {
            actor_role: 'admin',
            event_data: { revision_note: 'Audio terlalu pelan.' },
          }),
        ],
      }),
      on('2026-09-11'),
    );

    expect(detail.events[0].payload).toEqual({ note: 'Audio terlalu pelan.' });
  });

  it('reads a stored revision step that recorded no screenshots as having none (AC 8)', () => {
    const detail = toContentDetail(
      row({
        status: 'draft_revision',
        content_events: [
          stored('event-1', 'Revision Requested', '2026-09-11T08:00:00.000Z', {
            actor_role: 'admin',
            event_data: {
              revision_note: 'Perbaiki intro.',
              revision_note_html: '<p>Perbaiki intro.</p>',
              images: [],
            },
          }),
        ],
      }),
      on('2026-09-11'),
    );

    expect(detail.events[0].payload).toEqual({
      note: 'Perbaiki intro.',
      noteHtml: '<p>Perbaiki intro.</p>',
    });
  });

  it('drops a screenshot entry it cannot read rather than making one up (OWASP A05)', () => {
    const detail = toContentDetail(
      row({
        status: 'draft_revision',
        content_events: [
          stored('event-1', 'Revision Requested', '2026-09-11T08:00:00.000Z', {
            actor_role: 'admin',
            event_data: {
              revision_note: 'Perbaiki intro.',
              revision_note_html: '<p>Perbaiki intro.</p>',
              images: [
                { id: 7, content_type: 'image/png' },
                'not-an-image',
                { id: '33333333-3333-4333-8333-333333333333', content_type: 42 },
                {
                  id: '44444444-4444-4444-8444-444444444444',
                  content_type: 'image/jpeg',
                },
              ],
            },
          }),
        ],
      }),
      on('2026-09-11'),
    );

    expect(detail.events[0].payload).toMatchObject({
      images: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          contentType: 'image/jpeg',
        },
      ],
    });
  });

  it("carries the creator's note to the admin on the draft it came with", () => {
    const events = buildEvents(
      row({
        status: 'draft_review',
        submissions: [
          submission({
            creator_notes: 'Hook sudah diganti, musik royalty-free.',
          }),
        ],
      }),
    );

    expect(
      events.find((event) => event.type === 'draft_submitted'),
    ).toMatchObject({
      actor: { name: 'Rangga Pratama', role: 'creator' },
      payload: {
        version: 1,
        link: 'https://drive.google.com/draft-v1',
        note: 'Hook sudah diganti, musik royalty-free.',
      },
    });
  });

  it.each([[null], [''], ['   ']])(
    'leaves the note out of a draft whose creator note is %j',
    (creatorNotes) => {
      const events = buildEvents(
        row({
          status: 'draft_review',
          submissions: [submission({ creator_notes: creatorNotes })],
        }),
      );

      const draft = events.find((event) => event.type === 'draft_submitted');
      expect(draft?.payload).not.toHaveProperty('note');
    },
  );

  it('ignores a submission whose revision note says nothing', () => {
    const events = buildEvents(
      row({
        status: 'draft_revision',
        submissions: [submission({ revision_notes: '   ' })],
      }),
    );

    expect(events.some((event) => event.type === 'revision_requested')).toBe(
      false,
    );
  });

  it('adds the approval only while the content still sits in Draft Approved', () => {
    const events = buildEvents(
      row({
        status: 'draft_approved',
        updated_at: new Date('2026-09-12T09:00:00.000Z'),
        submissions: [submission()],
      }),
    );

    expect(
      events.find((event) => event.type === 'draft_approved'),
    ).toMatchObject({
      at: '2026-09-12T09:00:00.000Z',
      actor: { role: 'admin' },
    });
  });

  it('cannot claim an approval once the link has moved the status on', () => {
    const events = buildEvents(
      row({
        status: 'link_submitted',
        updated_at: new Date('2026-09-13T09:00:00.000Z'),
        submissions: [submission()],
      }),
    );

    expect(events.some((event) => event.type === 'draft_approved')).toBe(false);
  });

  it('ends a finished content with the link event carrying the video url', () => {
    const events = buildEvents(
      row({
        status: 'link_submitted',
        content_links: [
          linkRow('instagram', 'https://instagram.com/reel/abc', '2026-09-15'),
        ],
        video_submitted_at: new Date('2026-09-15T00:00:00.000Z'),
        submissions: [submission()],
      }),
    );

    expect(events.at(0)).toMatchObject({
      type: 'link_submitted',
      at: '2026-09-15',
      actor: { name: 'Rangga Pratama', role: 'creator' },
      payload: { link: 'https://instagram.com/reel/abc' },
    });
  });

  it('carries the first link of a cross-posted content, the one that set its submitted day', () => {
    const [link] = buildEvents(
      row({
        status: 'link_submitted',
        content_links: [
          linkRow(
            'tiktok',
            'https://www.tiktok.com/@rangga/video/2',
            '2026-09-17',
          ),
          linkRow(
            'instagram',
            'https://instagram.com/reel/first',
            '2026-09-15',
          ),
        ],
        video_submitted_at: new Date('2026-09-15T00:00:00.000Z'),
      }),
    );

    expect(link.payload).toEqual({ link: 'https://instagram.com/reel/first' });
  });

  it('dates the link by its day alone, because the hour it came in was never stored', () => {
    const [link] = buildEvents(
      row({
        status: 'link_submitted',
        video_submitted_at: new Date('2026-09-15T00:00:00.000Z'),
      }),
    );

    // Not midnight UTC dressed up as an instant, which the panel would show as 07.00 WIB.
    expect(link.at).toBe('2026-09-15');
  });

  it('keeps the link on top of a draft and a revision request from later the same day', () => {
    // The link closes the content, so nothing can follow it. Sorting its stored day as
    // midnight would put it under everything else that happened that day.
    const events = buildEvents(
      row({
        status: 'link_submitted',
        content_links: [
          linkRow('instagram', 'https://instagram.com/reel/abc', '2026-09-15'),
        ],
        video_submitted_at: new Date('2026-09-15T00:00:00.000Z'),
        submissions: [
          submission({
            created_at: new Date('2026-09-15T03:00:00.000Z'),
            updated_at: new Date('2026-09-15T04:00:00.000Z'),
            revision_notes: 'Audio terlalu pelan.',
          }),
        ],
      }),
    );

    expect(events.map((event) => event.type)).toEqual([
      'link_submitted',
      'revision_requested',
      'draft_submitted',
      'scheduled',
    ]);
  });

  it('starts a pending proposal with the creator who proposed it, not with an admin', () => {
    const events = buildEvents(row({ status: 'pending' }));

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'scheduled',
      at: '2026-09-01T03:00:00.000Z',
      actor: { name: 'Rangga Pratama', role: 'creator' },
    });
  });

  it('keeps a deterministic order when two events share a timestamp', () => {
    const same = new Date('2026-09-10T10:00:00.000Z');
    const events = buildEvents(
      row({
        submissions: [
          submission({
            id: 'bbbbbbbb-0000-0000-0000-000000000002',
            created_at: same,
          }),
          submission({
            id: 'bbbbbbbb-0000-0000-0000-000000000001',
            created_at: same,
          }),
        ],
      }),
    );

    const drafts = events.filter((event) => event.type === 'draft_submitted');
    expect(drafts.map((event) => event.id)).toEqual([
      'bbbbbbbb-0000-0000-0000-000000000002',
      'bbbbbbbb-0000-0000-0000-000000000001',
    ]);
  });
});

describe('toContentDetail', () => {
  it('joins the creator name, the ISO deadline day and the waiting side', () => {
    const detail = toContentDetail(row(), on('2026-09-20'));

    expect(detail).toMatchObject({
      name: 'Evg_Test 1',
      creatorName: 'Rangga Pratama',
      deadline: '2026-09-30',
      status: 'scheduled',
      waitingOn: 'creator',
      latestSubmissionId: null,
      creatorActions: ['submit_draft'],
    });
  });

  it('picks the latest hand-in whatever order the rows arrive in', () => {
    const detail = toContentDetail(
      row({
        status: 'draft_review',
        submissions: [
          submission({
            id: 'cccccccc-0000-0000-0000-000000000002',
            created_at: new Date('2026-09-14T10:00:00.000Z'),
          }),
          submission({
            id: 'cccccccc-0000-0000-0000-000000000001',
            created_at: new Date('2026-09-10T10:00:00.000Z'),
          }),
        ],
      }),
      on('2026-09-20'),
    );

    expect(detail.latestSubmissionId).toBe(
      'cccccccc-0000-0000-0000-000000000002',
    );
    expect(detail.waitingOn).toBe('admin');
  });

  it('uses the greater submission ID to break a latest-hand-in timestamp tie', () => {
    const submittedAt = new Date('2026-09-14T10:00:00.000Z');
    const detail = toContentDetail(
      row({
        status: 'draft_review',
        submissions: [
          submission({
            id: 'cccccccc-0000-0000-0000-000000000001',
            created_at: submittedAt,
          }),
          submission({
            id: 'cccccccc-0000-0000-0000-000000000002',
            created_at: submittedAt,
          }),
        ],
      }),
      on('2026-09-20'),
    );

    expect(detail.latestSubmissionId).toBe(
      'cccccccc-0000-0000-0000-000000000002',
    );
  });

  it('flags overdue work and never finished work', () => {
    const overdue = toContentDetail(
      row({ status: 'draft_revision' }),
      on('2026-10-01'),
    );
    const done = toContentDetail(
      row({
        status: 'link_submitted',
        video_submitted_at: new Date('2026-09-28T00:00:00.000Z'),
      }),
      on('2026-10-01'),
    );

    expect(overdue.tags).toEqual(['overdue']);
    expect(done.tags).toEqual([]);
  });

  it('counts overdue by the Jakarta day, which starts seven hours before the UTC one', () => {
    // 18:00 UTC on the deadline day is already 01:00 the next day in Jakarta.
    const detail = toContentDetail(row(), new Date('2026-09-30T18:00:00.000Z'));

    expect(detail.tags).toEqual(['overdue']);
  });

  it('never tags a pending proposal as overdue', () => {
    const detail = toContentDetail(
      row({ status: 'pending' }),
      on('2026-10-05'),
    );

    expect(detail.tags).toEqual([]);
  });

  it('tags a late submission by the latest draft, whatever order the rows arrive in', () => {
    const detail = toContentDetail(
      row({
        status: 'draft_review',
        submissions: [
          submission({
            id: 'dddddddd-0000-0000-0000-000000000002',
            created_at: new Date('2026-10-02T03:00:00.000Z'),
          }),
          submission({
            id: 'dddddddd-0000-0000-0000-000000000001',
            created_at: new Date('2026-09-10T10:00:00.000Z'),
          }),
        ],
      }),
      on('2026-10-03'),
    );

    expect(detail.tags).toEqual(['overdue']);
  });

  it('tags a video link that came in after the deadline day as a late submission', () => {
    const detail = toContentDetail(
      row({
        status: 'link_submitted',
        video_submitted_at: new Date('2026-10-02T00:00:00.000Z'),
      }),
      on('2026-10-03'),
    );

    expect(detail.tags).toEqual(['late_submission']);
  });

  it('tags a link handed in without an approval from the flag stored at hand-in', () => {
    const detail = toContentDetail(
      row({
        status: 'link_submitted',
        video_submitted_at: new Date('2026-09-28T00:00:00.000Z'),
        approval_bypassed: true,
      }),
      on('2026-10-03'),
    );

    expect(detail.tags).toEqual(['approval_bypassed']);
  });

  it('opens the H-1 video hand-in by the Jakarta day too', () => {
    // 18:00 UTC on the 28th is 01:00 on the 29th in Jakarta, the day before the deadline.
    const inReview = row({ status: 'draft_review' });
    const before = toContentDetail(inReview, on('2026-09-28'));
    const dayBefore = toContentDetail(
      inReview,
      new Date('2026-09-28T18:00:00.000Z'),
    );

    expect(before.creatorActions).toEqual([]);
    expect(dayBefore.creatorActions).toEqual(['submit_video']);
  });

  // PBI-14 AC 5: the panel offers what the Task Saya row offers for the creator's own proposal.
  it('offers withdrawing a pending proposal, and no hand-in', () => {
    const detail = toContentDetail(row({ status: 'pending' }), on('2026-09-20'));

    expect(detail.creatorActions).toEqual(['cancel_proposal']);
  });

  it('offers no withdrawal of a proposal an early end closed', () => {
    const detail = toContentDetail(
      row({ status: 'pending', closed_at: new Date('2026-09-19T03:00:00.000Z') }),
      on('2026-09-20'),
    );

    expect(detail.creatorActions).toEqual([]);
  });

  it('offers the creator hand-in buttons a finished content no longer has', () => {
    const detail = toContentDetail(
      row({
        status: 'link_submitted',
        video_submitted_at: new Date('2026-09-28T00:00:00.000Z'),
      }),
      on('2026-09-20'),
    );

    expect(detail.creatorActions).toEqual([]);
    expect(detail.waitingOn).toBeNull();
  });
});

describe('toContentDetail edit window (PBI-25)', () => {
  const ADMIN_VIEW = { bufferDays: 5 };

  it('gives an admin the days the deadline may move to: today plus the buffer up to H-5 (AC 3)', () => {
    const detail = toContentDetail(row(), on('2026-09-21'), ADMIN_VIEW);

    expect(detail.edit).toEqual({
      earliestDeadline: '2026-09-26',
      latestDeadline: '2026-11-25',
    });
  });

  it('gives a creator no window, since only an admin edits', () => {
    expect(toContentDetail(row(), on('2026-09-21')).edit).toBeNull();
  });

  it('closes the window once a draft exists, so Ubah and Hapus are hidden (AC 1)', () => {
    const detail = toContentDetail(
      row({
        status: 'draft_review',
        submissions: [
          {
            id: 'sub-1',
            link: 'https://drive.google.com/v1',
            created_at: new Date('2026-09-20T03:00:00.000Z'),
            updated_at: new Date('2026-09-20T03:00:00.000Z'),
            revision_notes: null,
            revision_notes_html: null,
            revision_note_images: [],
            creator_notes: null,
          },
        ],
      }),
      on('2026-09-21'),
      ADMIN_VIEW,
    );

    expect(detail.edit).toBeNull();
  });

  it('closes the window once the contract’s invoice is finalized (AC 9)', () => {
    const base = row();
    const detail = toContentDetail(
      row({
        contracts: { ...base.contracts, invoice: { status: 'finalized' } },
      }),
      on('2026-09-21'),
      ADMIN_VIEW,
    );

    expect(detail.edit).toBeNull();
  });

  it('opens the window before the contract has an invoice', () => {
    const base = row();
    const detail = toContentDetail(
      row({ contracts: { ...base.contracts, invoice: null } }),
      on('2026-09-21'),
      ADMIN_VIEW,
    );

    expect(detail.edit).not.toBeNull();
  });
});

describe('toContentDetail links (PBI-38)', () => {
  it('lists each link with its platform, url and submitted day, first link first', () => {
    const detail = toContentDetail(
      row({
        status: 'link_submitted',
        content_links: [
          linkRow('instagram', 'https://instagram.com/reel/abc', '2026-09-15'),
          linkRow(
            'tiktok',
            'https://www.tiktok.com/@rangga/video/1',
            '2026-09-17',
          ),
        ],
        video_submitted_at: new Date('2026-09-15T00:00:00.000Z'),
      }),
      on('2026-09-18'),
    );

    expect(detail.links).toEqual([
      {
        platform: 'instagram',
        url: 'https://instagram.com/reel/abc',
        submittedAt: '2026-09-15',
        performance: UNMEASURED,
      },
      {
        platform: 'tiktok',
        url: 'https://www.tiktok.com/@rangga/video/1',
        submittedAt: '2026-09-17',
        performance: UNMEASURED,
      },
    ]);
  });

  it('keeps a link from before platforms were recorded, with no platform', () => {
    const detail = toContentDetail(
      row({
        status: 'link_submitted',
        content_links: [
          linkRow(null, 'https://example.com/video/old', '2026-09-15'),
        ],
        video_submitted_at: new Date('2026-09-15T00:00:00.000Z'),
      }),
      on('2026-09-18'),
    );

    expect(detail.links).toEqual([
      {
        platform: null,
        url: 'https://example.com/video/old',
        submittedAt: '2026-09-15',
        // No platform to be measured on, so no numbers and no state either.
        performance: null,
      },
    ]);
  });

  it('has no links before the first is submitted', () => {
    expect(toContentDetail(row(), on('2026-09-18')).links).toEqual([]);
  });
});

describe('toContentDetail link performance (PBI-27)', () => {
  const SUBMITTED = {
    status: 'link_submitted' as const,
    video_submitted_at: new Date('2026-09-15T00:00:00.000Z'),
  };

  it('gives each link its four numbers and state, an empty one as no data and a 0 as 0 (AC 1-3, 19)', () => {
    const detail = toContentDetail(
      row({
        ...SUBMITTED,
        content_links: [
          {
            ...linkRow(
              'instagram',
              'https://instagram.com/reel/abc',
              '2026-09-15',
            ),
            views: 12400,
            likes: 0,
            data_state: 'synced',
            last_synced_at: new Date('2026-09-17T19:00:00.000Z'),
          },
        ],
        contracts: {
          ...row().contracts,
          creators: {
            first_name: 'Rangga',
            middle_name: null,
            last_name: 'Pratama',
            social_accounts: [
              {
                platform: 'instagram',
                is_connected: true,
                platform_user_id: '1784',
              },
            ],
          },
        },
      }),
      on('2026-09-18'),
    );

    expect(detail.links[0].performance).toEqual({
      views: 12400,
      likes: 0,
      comments: null,
      shares: null,
      state: 'synced',
      lastSyncedAt: '2026-09-17T19:00:00.000Z',
      manualAt: null,
      manualBy: null,
    });
  });

  it("reads a waiting link as waiting once the creator's account on its platform is connected", () => {
    const detail = toContentDetail(
      row({
        ...SUBMITTED,
        content_links: [
          linkRow('instagram', 'https://instagram.com/reel/abc', '2026-09-15'),
          linkRow(
            'tiktok',
            'https://www.tiktok.com/@rangga/video/1',
            '2026-09-15',
          ),
        ],
        contracts: {
          ...row().contracts,
          creators: {
            first_name: 'Rangga',
            middle_name: null,
            last_name: 'Pratama',
            social_accounts: [
              {
                platform: 'instagram',
                is_connected: true,
                platform_user_id: '1784',
              },
            ],
          },
        },
      }),
      on('2026-09-18'),
    );

    expect(detail.links.map((link) => link.performance?.state)).toEqual([
      'waiting',
      'not_connected',
    ]);
  });

  it('gives the time an admin filled a link in, and that admin by email (AC 3)', () => {
    const detail = toContentDetail(
      row({
        ...SUBMITTED,
        content_links: [
          {
            ...linkRow(
              'tiktok',
              'https://www.tiktok.com/@rangga/video/1',
              '2026-09-15',
            ),
            views: 5000,
            data_state: 'manual',
            manual_at: new Date('2026-09-18T03:00:00.000Z'),
            manual_users: { email: 'sinta.admin@tofly.id' },
          },
        ],
      }),
      on('2026-09-18'),
    );

    expect(detail.links[0].performance).toMatchObject({
      state: 'manual',
      manualAt: '2026-09-18T03:00:00.000Z',
      manualBy: 'sinta.admin@tofly.id',
    });
  });
});

describe('toContentDetail with a stored history', () => {
  const ADMIN = { actor_name: 'Admin', actor_role: 'admin' };

  // Newest first, as the service orders them.
  const history = [
    stored('e6', 'Link Submitted', '2026-09-20T05:00:00.000Z', {
      event_data: { link: 'https://www.tiktok.com/@rangga/video/1' },
    }),
    stored('e5', 'Draft Approved', '2026-09-18T07:00:00.000Z', ADMIN),
    stored('e4', 'Draft Submitted', '2026-09-16T03:00:00.000Z', {
      event_data: {
        version: 2,
        link: 'https://drive.google.com/v2',
        note: 'Hook sudah diganti.',
      },
    }),
    stored('e3', 'Revision Requested', '2026-09-12T07:00:00.000Z', {
      ...ADMIN,
      event_data: { revision_note: 'Hook kurang kuat.' },
    }),
    stored('e2', 'Draft Submitted', '2026-09-10T03:00:00.000Z', {
      event_data: { version: 1, link: 'https://drive.google.com/v1' },
    }),
    stored('e1', 'Scheduled', '2026-09-01T03:00:00.000Z', ADMIN),
  ];

  it('answers the stored steps in their stored order, worded for the panel', () => {
    const detail = toContentDetail(
      row({
        status: 'link_submitted',
        content_links: [
          linkRow(
            'tiktok',
            'https://www.tiktok.com/@rangga/video/1',
            '2026-09-20',
          ),
        ],
        video_submitted_at: new Date('2026-09-20T00:00:00.000Z'),
        content_events: history,
      }),
      on('2026-09-21'),
    );

    expect(detail.events).toEqual([
      {
        id: 'e6',
        type: 'link_submitted',
        at: '2026-09-20T05:00:00.000Z',
        actor: { name: 'Rangga Pratama', role: 'creator' },
        payload: { link: 'https://www.tiktok.com/@rangga/video/1' },
      },
      {
        id: 'e5',
        type: 'draft_approved',
        at: '2026-09-18T07:00:00.000Z',
        actor: { name: null, role: 'admin' },
      },
      {
        id: 'e4',
        type: 'draft_submitted',
        at: '2026-09-16T03:00:00.000Z',
        actor: { name: 'Rangga Pratama', role: 'creator' },
        payload: {
          version: 2,
          link: 'https://drive.google.com/v2',
          note: 'Hook sudah diganti.',
        },
      },
      {
        id: 'e3',
        type: 'revision_requested',
        at: '2026-09-12T07:00:00.000Z',
        actor: { name: null, role: 'admin' },
        payload: { note: 'Hook kurang kuat.' },
      },
      {
        id: 'e2',
        type: 'draft_submitted',
        at: '2026-09-10T03:00:00.000Z',
        actor: { name: 'Rangga Pratama', role: 'creator' },
        payload: { version: 1, link: 'https://drive.google.com/v1' },
      },
      {
        id: 'e1',
        type: 'scheduled',
        at: '2026-09-01T03:00:00.000Z',
        actor: { name: null, role: 'admin' },
      },
    ]);
  });

  it('keeps the approval once the link is in, which the status alone can no longer prove', () => {
    const detail = toContentDetail(
      row({ status: 'link_submitted', content_events: history }),
      on('2026-09-21'),
    );

    expect(detail.events.map((event) => event.type)).toContain(
      'draft_approved',
    );
  });

  it("never sends an admin's stored name, even one written before names were scrubbed (OWASP A01)", () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e1', 'Scheduled', '2026-09-01T03:00:00.000Z', {
            actor_name: 'admin@tofly.id',
            actor_role: 'admin',
          }),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events[0].actor).toEqual({ name: null, role: 'admin' });
    expect(JSON.stringify(detail)).not.toContain('admin@tofly.id');
  });

  it('words a creator comment and an approved proposal as steps of their own', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e3', 'Creator Comment', '2026-09-03T03:00:00.000Z', {
            event_data: { comment: 'Boleh mundur sehari?' },
          }),
          stored('e2', 'Proposal Approved', '2026-09-02T03:00:00.000Z', ADMIN),
          stored('e1', 'Scheduled', '2026-09-01T03:00:00.000Z'),
        ],
      }),
      on('2026-09-21'),
    );

    expect(
      detail.events.map((event) => [event.type, event.actor, event.payload]),
    ).toEqual([
      [
        'creator_comment',
        { name: 'Rangga Pratama', role: 'creator' },
        { note: 'Boleh mundur sehari?' },
      ],
      ['proposal_approved', { name: null, role: 'admin' }, undefined],
      ['scheduled', { name: 'Rangga Pratama', role: 'creator' }, undefined],
    ]);
  });

  // PBI-27 AC 16: numbers an admin typed in are a step of the timeline, naming the platform.
  it('words manual performance numbers as a step by an admin, naming the platform', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e2', 'Performance Entered', '2026-09-04T03:00:00.000Z', {
            ...ADMIN,
            event_data: {
              platform: 'tiktok',
              before: { views: null, state: 'not_connected' },
              after: { views: 500, state: 'manual' },
            },
          }),
          stored('e1', 'Scheduled', '2026-09-01T03:00:00.000Z'),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events[0]).toEqual({
      id: 'e2',
      type: 'performance_entered',
      at: '2026-09-04T03:00:00.000Z',
      actor: { name: null, role: 'admin' },
      payload: {
        platform: 'tiktok',
        changes: [{ metric: 'views', before: null, after: 500 }],
      },
    });
  });

  it('reads a proposal the system scheduled at H-1 as a step by the system, not by anyone', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e2', 'Auto Scheduled', '2026-09-02T03:00:00.000Z', {
            actor_name: 'Sistem',
            actor_role: 'system',
          }),
          stored('e1', 'Scheduled', '2026-09-01T03:00:00.000Z'),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events[0]).toEqual({
      id: 'e2',
      type: 'auto_scheduled',
      at: '2026-09-02T03:00:00.000Z',
      actor: { name: null, role: 'system' },
    });
  });

  it('words an edit as a step by an admin, carrying each changed field’s old and new value (AC 4)', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e2', 'Content Updated', '2026-09-05T03:00:00.000Z', {
            ...ADMIN,
            event_data: {
              changes: {
                deadline: { from: '2026-09-30', to: '2026-10-02' },
                brief: { from: 'Lama', to: 'Baru' },
              },
            },
          }),
          stored('e1', 'Scheduled', '2026-09-01T03:00:00.000Z', ADMIN),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events[0]).toEqual({
      id: 'e2',
      type: 'content_updated',
      at: '2026-09-05T03:00:00.000Z',
      actor: { name: null, role: 'admin' },
      payload: {
        changes: {
          deadline: { from: '2026-09-30', to: '2026-10-02' },
          brief: { from: 'Lama', to: 'Baru' },
        },
      },
    });
  });

  it('keeps only the edited fields it knows, each with text on both sides', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e1', 'Content Updated', '2026-09-05T03:00:00.000Z', {
            ...ADMIN,
            event_data: {
              changes: {
                name: { from: 'Lama', to: 'Baru' },
                deadline: { from: '2026-09-30', to: 7 },
                status: { from: 'scheduled', to: 'link_submitted' },
                brief: 'Baru',
              },
            },
          }),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events[0].payload).toEqual({
      changes: { name: { from: 'Lama', to: 'Baru' } },
    });
  });

  it('reads an edit whose changes are not an object as a step without details', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e1', 'Content Updated', '2026-09-05T03:00:00.000Z', {
            ...ADMIN,
            event_data: { changes: ['deadline'] },
          }),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events[0]).toMatchObject({ type: 'content_updated', payload: {} });
  });

  it('skips a step of a kind this build does not know, and data fields that are not the right type', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e3', 'Content Archived', '2026-09-03T03:00:00.000Z', ADMIN),
          stored('e2', 'Draft Submitted', '2026-09-02T03:00:00.000Z', {
            event_data: { version: 'two', link: 42, note: '   ' },
          }),
          stored('e1', 'Scheduled', '2026-09-01T03:00:00.000Z', ADMIN),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events.map((event) => event.id)).toEqual(['e2', 'e1']);
    expect(detail.events[0].payload).toEqual({});
  });

  it('reads a stored history whose data is not an object as a step without details', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e1', 'Link Submitted', '2026-09-01T03:00:00.000Z', {
            event_data: null,
          }),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events).toEqual([
      {
        id: 'e1',
        type: 'link_submitted',
        at: '2026-09-01T03:00:00.000Z',
        actor: { name: 'Rangga Pratama', role: 'creator' },
        payload: {},
      },
    ]);
  });

  // PBI-38 AC 12: one step per link, naming its platform. A replaced link stays a link step, so
  // a panel that knows no other kind keeps showing it, and says it replaced another.
  it('names the platform of each link step and marks a replaced link as such', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e2', 'Link Replaced', '2026-09-03T03:00:00.000Z', {
            ...ADMIN,
            event_data: {
              link: 'https://www.instagram.com/p/New1/',
              platform: 'instagram',
              previous_link: 'https://www.instagram.com/reel/Old1/',
            },
          }),
          stored('e1', 'Link Submitted', '2026-09-01T03:00:00.000Z', {
            event_data: {
              link: 'https://www.instagram.com/reel/Old1/',
              platform: 'instagram',
            },
          }),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events).toEqual([
      {
        id: 'e2',
        type: 'link_submitted',
        at: '2026-09-03T03:00:00.000Z',
        actor: { name: null, role: 'admin' },
        payload: {
          link: 'https://www.instagram.com/p/New1/',
          platform: 'instagram',
          replaced: true,
        },
      },
      {
        id: 'e1',
        type: 'link_submitted',
        at: '2026-09-01T03:00:00.000Z',
        actor: { name: 'Rangga Pratama', role: 'creator' },
        payload: {
          link: 'https://www.instagram.com/reel/Old1/',
          platform: 'instagram',
        },
      },
    ]);
  });

  it('leaves out a stored platform the app does not know', () => {
    const detail = toContentDetail(
      row({
        content_events: [
          stored('e1', 'Link Submitted', '2026-09-01T03:00:00.000Z', {
            event_data: { link: 'https://youtu.be/x', platform: 'youtube' },
          }),
        ],
      }),
      on('2026-09-21'),
    );

    expect(detail.events[0].payload).toEqual({ link: 'https://youtu.be/x' });
  });

  it('falls back to the journey its rows prove when nothing was stored for it', () => {
    const detail = toContentDetail(
      row({ content_events: [] }),
      on('2026-09-21'),
    );

    expect(detail.events).toEqual([
      expect.objectContaining({
        type: 'scheduled',
        actor: { name: null, role: 'admin' },
      }),
    ]);
  });
});

// PBI-37 (AC 7): content an early end closed shows "Ditutup" and cannot be worked on.
describe('toContentDetail, a closed content', () => {
  const CLOSED = new Date('2026-09-25T03:00:00.000Z');

  it('says when it was closed, and null while it is open', () => {
    expect(toContentDetail(row({ closed_at: CLOSED }), on('2026-10-05')).closedAt).toBe(
      '2026-09-25T03:00:00.000Z',
    );
    expect(toContentDetail(row(), on('2026-09-20')).closedAt).toBeNull();
  });

  it('offers the creator nothing to do and flags nothing overdue', () => {
    const detail = toContentDetail(row({ closed_at: CLOSED }), on('2026-10-05'));

    expect(detail.creatorActions).toEqual([]);
    expect(detail.tags).toEqual([]);
  });

  it('gives an admin no edit window', () => {
    expect(
      toContentDetail(row({ closed_at: CLOSED }), on('2026-09-21'), { bufferDays: 5 }).edit,
    ).toBeNull();
  });
});
