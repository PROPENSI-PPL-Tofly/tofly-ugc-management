import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

export interface ContentEventRecord {
  id: string;
  content_id: string;
  event_type: ContentEventType;
  actor_name: string;
  actor_role: ContentEventActorRole;
  occurred_at: Date;
  event_data: Prisma.JsonValue;
}

export type ContentEventType =
  | 'Scheduled'
  | 'Draft Submitted'
  | 'Revision Requested'
  | 'Draft Approved'
  | 'Link Submitted'
  | 'Link Replaced'
  | 'Creator Comment';

export type ContentEventActorRole = 'admin' | 'creator';

interface ContentEventBase<
  TType extends ContentEventType,
  TData extends Record<string, unknown>,
> {
  content_id: string;
  event_type: TType;
  actor_name: string;
  actor_role: ContentEventActorRole;
  occurred_at: Date;
  event_data: TData;
}

export type ContentEventInput =
  | ContentEventBase<'Scheduled', Record<string, never>>
  | ContentEventBase<
      'Draft Submitted',
      { version: number; link: string; note?: string }
    >
  | ContentEventBase<'Revision Requested', { revision_note: string }>
  | ContentEventBase<'Draft Approved', Record<string, never>>
  | ContentEventBase<'Link Submitted', { link: string; platform?: string }>
  | ContentEventBase<
      'Link Replaced',
      { link: string; platform: string; previous_link: string }
    >
  | ContentEventBase<'Creator Comment', { comment: string }>;

export type ContentEventOrder = readonly [
  { occurred_at: 'desc' },
  { id: 'desc' },
];

export interface ContentEventQuery {
  where: { content_id: string };
  orderBy: ContentEventOrder;
}

/** The small Prisma surface needed to read one content item's event history. */
export interface ContentEventHistoryClient {
  contents: {
    findUnique(args: {
      where: { id: string };
      select: { id: true };
    }): Promise<{ id: string } | null>;
  };
  content_events: {
    findMany(query: ContentEventQuery): Promise<ContentEventRecord[]>;
    create(args: { data: ContentEventInput }): Promise<unknown>;
  };
}

const CONTENT_EVENT_TYPES: readonly ContentEventType[] = [
  'Scheduled',
  'Draft Submitted',
  'Revision Requested',
  'Draft Approved',
  'Link Submitted',
  'Link Replaced',
  'Creator Comment',
];

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonblankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * How one event type judges its data (Strategy): it names each field that is wrong, and what is
 * wrong with it. The validator picks the rule by the event's type and never asks which type it is.
 */
type EventDataRule = (data: Record<string, unknown>) => Record<string, string>;

/** A rule for data that must carry these fields, each a nonblank string. */
function nonblank(...fields: readonly string[]): EventDataRule {
  return (data) => {
    const errors: Record<string, string> = {};
    for (const field of fields) {
      if (!isNonblankString(data[field])) {
        errors[field] = 'Wajib diisi';
      }
    }
    return errors;
  };
}

/** Data the history keeps as it comes: nothing in it is required. */
const anyData: EventDataRule = () => ({});

const draftSubmitted: EventDataRule = (data) => {
  const errors: Record<string, string> = {};
  if (
    typeof data.version !== 'number' ||
    !Number.isInteger(data.version) ||
    data.version <= 0
  ) {
    errors.version = 'Harus berupa bilangan bulat positif';
  }
  return { ...errors, ...nonblank('link')(data) };
};

// One rule per event type. `satisfies` makes the compiler refuse a type without a rule, so a new
// event cannot be stored with its data unjudged.
const EVENT_DATA_RULES = {
  Scheduled: anyData,
  'Draft Submitted': draftSubmitted,
  'Revision Requested': nonblank('revision_note'),
  'Draft Approved': anyData,
  'Link Submitted': nonblank('link'),
  'Link Replaced': nonblank('link', 'platform', 'previous_link'),
  'Creator Comment': nonblank('comment'),
} satisfies Record<ContentEventType, EventDataRule>;

function invalidContentEvent(
  errors: Record<string, string>,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    message: 'Data event konten tidak valid',
    errors,
  });
}

function assertContentEventInput(
  input: unknown,
): asserts input is ContentEventInput {
  if (!isObject(input)) {
    throw invalidContentEvent({ event: 'Harus berupa objek' });
  }

  const errors: Record<string, string> = {};
  if (!isNonblankString(input.content_id)) {
    errors.content_id = 'Wajib diisi';
  }
  if (!isNonblankString(input.actor_name)) {
    errors.actor_name = 'Wajib diisi';
  }
  if (input.actor_role !== 'admin' && input.actor_role !== 'creator') {
    errors.actor_role = 'Harus berupa admin atau creator';
  }
  if (
    !(input.occurred_at instanceof Date) ||
    !Number.isFinite(input.occurred_at.getTime())
  ) {
    errors.occurred_at = 'Harus berupa timestamp yang valid';
  }

  const validEventType = CONTENT_EVENT_TYPES.includes(
    input.event_type as ContentEventType,
  );
  if (!validEventType) {
    errors.event_type = 'Jenis event tidak didukung';
  }

  const eventData = input.event_data;
  if (!isObject(eventData)) {
    errors.event_data = 'Harus berupa objek';
  } else if (validEventType) {
    Object.assign(
      errors,
      EVENT_DATA_RULES[input.event_type as ContentEventType](eventData),
    );
  }

  if (Object.keys(errors).length > 0) {
    throw invalidContentEvent(errors);
  }
}

@Injectable()
export class ContentEventHistoryService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: ContentEventHistoryClient,
  ) {}

  async getForContent(contentId: string): Promise<ContentEventRecord[]> {
    const content = await this.prisma.contents.findUnique({
      where: { id: contentId },
      select: { id: true },
    });
    if (!content) {
      throw new NotFoundException({
        code: 'CONTENT_NOT_FOUND',
        message: 'Konten tidak ditemukan',
      });
    }

    return this.prisma.content_events.findMany({
      where: { content_id: contentId },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
    });
  }

  async record(input: ContentEventInput): Promise<void> {
    assertContentEventInput(input);
    await this.prisma.content_events.create({ data: input });
  }
}
