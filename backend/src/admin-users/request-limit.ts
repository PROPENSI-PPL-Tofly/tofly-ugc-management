// Five emailed codes an hour per Super Admin (PBI-23 and SCRUM-330), the rule a sign-in code
// follows too (PBI-39). Asked inside the caller's transaction, after the caller's advisory lock,
// so two requests at once cannot both take the last slot (OWASP A06:2025).

import { HttpException, HttpStatus } from '@nestjs/common';
import {
  MAX_REQUESTS_PER_WINDOW,
  REQUEST_WINDOW_MINUTES,
} from '../auth/email/code-request.service.js';

const MINUTE_MS = 60_000;

/** The part of a code table the limit reads. */
export interface RequestLog {
  count(args: object): Promise<number>;
  findFirst(args: object): Promise<unknown>;
}

function addMinutes(moment: Date, minutes: number): Date {
  return new Date(moment.getTime() + minutes * MINUTE_MS);
}

/** Refuses with 429, saying when the oldest request of the hour frees a slot. */
export async function refuseOverHourlyLimit(
  rows: RequestLog,
  owner: Record<string, string>,
  now: Date,
): Promise<void> {
  const recent = {
    ...owner,
    created_at: { gt: addMinutes(now, -REQUEST_WINDOW_MINUTES) },
  };
  if ((await rows.count({ where: recent })) < MAX_REQUESTS_PER_WINDOW) return;

  const oldest = (await rows.findFirst({
    where: recent,
    orderBy: { created_at: 'asc' },
    select: { created_at: true },
  })) as { created_at: Date };
  const freesAt = addMinutes(oldest.created_at, REQUEST_WINDOW_MINUTES);
  const retryAfterMinutes = Math.ceil(
    (freesAt.getTime() - now.getTime()) / MINUTE_MS,
  );
  throw new HttpException(
    {
      code: 'CONFIRMATION_LIMITED',
      message: `Terlalu banyak permintaan. Coba lagi dalam ${retryAfterMinutes} menit.`,
      retryAfterMinutes,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
