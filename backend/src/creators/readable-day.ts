// How a day reads in a message to an Admin. In its own file so the deadline rules
// (src/deadline-buffer/deadline-window.ts) can use it without importing evergreen.ts, which
// imports them: that import cycle was the only one left once type-only imports are erased.

const READABLE_DAY = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A YYYY-MM-DD day as admins read it in a message, e.g. "3 Okt 2026". */
export function readableDay(day: string): string {
  return READABLE_DAY.format(new Date(`${day}T00:00:00Z`));
}
