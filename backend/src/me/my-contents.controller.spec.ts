import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DEV_CREATOR_HEADER } from '../auth/dev-creator.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ContentDetailService } from '../contents/content-detail.service.js';
import { MyContentsController } from './my-contents.controller.js';
import { MyContentsService } from './my-contents.service.js';

const CREATOR_ID = '5b0c8a4e-2f1d-4c3b-9a8e-7d6f5e4c3b2a';
// A well-formed UUID (version 4, RFC 9562 variant), as the database generates: ParseUUIDPipe
// checks both digits since @nestjs/common 12.6.
const CONTENT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const EMPTY = {
  items: [],
  page: 1,
  pageSize: 10,
  total: 0,
  totalPages: 1,
  tabCounts: { all: 0, to_do: 0, waiting_admin: 0, done: 0 },
};
const DEFAULTS = { tab: 'all', sort: 'deadline_asc' };
const DETAIL = {
  id: CONTENT_ID,
  name: 'Evg_Test 1',
  type: 'evergreen',
  brief: '',
  deadline: '2026-09-30',
  status: 'scheduled',
  creatorName: 'Rangga Pratama',
  tags: [],
  waitingOn: 'creator',
  latestSubmissionId: null,
  creatorActions: ['submit_draft'],
  events: [],
};

describe('MyContentsController', () => {
  const contents = { list: vi.fn() };
  const detail = { getDetail: vi.fn() };
  const prisma = { creators: { findUnique: vi.fn() } };
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [MyContentsController],
      providers: [
        { provide: MyContentsService, useValue: contents },
        { provide: ContentDetailService, useValue: detail },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.stubEnv('DEV_AUTH_ENABLED', 'true');
    vi.stubEnv('NODE_ENV', 'test');
    contents.list.mockReset().mockResolvedValue(EMPTY);
    detail.getDetail.mockReset().mockResolvedValue(DETAIL);
    prisma.creators.findUnique
      .mockReset()
      .mockResolvedValue({ id: CREATOR_ID });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function get(query = '') {
    return request(app.getHttpServer())
      .get(`/me/contents${query}`)
      .set(DEV_CREATOR_HEADER, CREATOR_ID);
  }

  it("lists the calling creator's contents, first page of 10 in Semua by nearest deadline by default", async () => {
    const before = Date.now();

    const response = await get();

    expect(response.status).toBe(200);
    expect(response.body).toEqual(EMPTY);
    const [creatorId, paging, now] = contents.list.mock.calls[0];
    expect(creatorId).toBe(CREATOR_ID);
    expect(paging).toEqual({ page: 1, pageSize: 10, ...DEFAULTS });
    expect((now as Date).getTime()).toBeGreaterThanOrEqual(before);
  });

  it('passes the requested page and page size through', async () => {
    await get('?page=2&pageSize=20');

    expect(contents.list).toHaveBeenCalledWith(
      CREATOR_ID,
      { page: 2, pageSize: 20, ...DEFAULTS },
      expect.any(Date),
    );
  });

  it('passes a status filter through with the page', async () => {
    await get('?status=draft_review&page=2');

    expect(contents.list).toHaveBeenCalledWith(
      CREATOR_ID,
      { page: 2, pageSize: 10, ...DEFAULTS, statuses: ['draft_review'] },
      expect.any(Date),
    );
  });

  // The names here are the ones the frontend sends (my-tasks-api.ts); a filter spelled
  // differently on either side would be ignored without a sound, so each one is pinned.
  it('reads every Task Saya parameter under the name the page sends', async () => {
    await get(
      '?tab=to_do&q=serum&type=evergreen&type=specific&status=scheduled&status=draft_revision' +
        '&overdue=true&deadlineFrom=2026-10-01&deadlineTo=2026-10-31&sort=deadline_desc',
    );

    expect(contents.list).toHaveBeenCalledWith(
      CREATOR_ID,
      {
        page: 1,
        pageSize: 10,
        tab: 'to_do',
        q: 'serum',
        types: ['evergreen', 'specific'],
        statuses: ['scheduled', 'draft_revision'],
        overdue: true,
        deadlineFrom: '2026-10-01',
        deadlineTo: '2026-10-31',
        sort: 'deadline_desc',
      },
      expect.any(Date),
    );
  });

  it.each([
    ['a non-numeric page', '?page=abc'],
    ['an unknown status', '?status=done'],
    ['an unknown tab', '?tab=action'],
    ['an unknown sort', '?sort=asc'],
    [
      'a period that ends before it starts',
      '?deadlineFrom=2026-10-31&deadlineTo=2026-10-01',
    ],
    ['page 0', '?page=0'],
    ['a SQL payload as page size', '?pageSize=5;DROP TABLE contents'],
    ['a page size above the cap', '?pageSize=51'],
  ])('answers 400 for %s before reading anything', async (_label, query) => {
    const response = await get(query);

    expect(response.status).toBe(400);
    expect(contents.list).not.toHaveBeenCalled();
  });

  it('answers 401 without listing anything when no creator is identified', async () => {
    const response = await request(app.getHttpServer()).get('/me/contents');

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(contents.list).not.toHaveBeenCalled();
  });

  it('answers 401 in production even with dev auth switched on', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    const response = await get();

    expect(response.status).toBe(401);
    expect(contents.list).not.toHaveBeenCalled();
  });

  it('answers GET /me/contents/:id with the detail, scoped to the calling creator', async () => {
    const before = Date.now();

    const response = await request(app.getHttpServer())
      .get(`/me/contents/${CONTENT_ID}`)
      .set(DEV_CREATOR_HEADER, CREATOR_ID);

    expect(response.status).toBe(200);
    expect(response.body).toEqual(DETAIL);
    const [id, now, options] = detail.getDetail.mock.calls[0];
    expect(id).toBe(CONTENT_ID);
    expect((now as Date).getTime()).toBeGreaterThanOrEqual(before);
    expect(options).toEqual({ creatorId: CREATOR_ID });
  });

  it.each([
    ['text', 'not-a-uuid'],
    // UUID-shaped but with no valid version or variant digit; 12.0's pipe let it through.
    [
      'a UUID-shaped id with no valid variant',
      '11111111-1111-1111-1111-111111111111',
    ],
  ])(
    'answers 400 for a malformed content id (%s) before the detail service is touched',
    async (_label, id) => {
      const response = await request(app.getHttpServer())
        .get(`/me/contents/${id}`)
        .set(DEV_CREATOR_HEADER, CREATOR_ID);

      expect(response.status).toBe(400);
      expect(detail.getDetail).not.toHaveBeenCalled();
    },
  );

  it('answers 401 for the detail without reading anything when no creator is identified', async () => {
    const response = await request(app.getHttpServer()).get(
      `/me/contents/${CONTENT_ID}`,
    );

    expect(response.status).toBe(401);
    expect(detail.getDetail).not.toHaveBeenCalled();
  });
});
