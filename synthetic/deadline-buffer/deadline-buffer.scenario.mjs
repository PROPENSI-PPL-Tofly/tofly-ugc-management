// The Deadline Buffer synthetic check (SCRUM-298): a scripted, paced walk through "Atur Buffer
// Deadline" and the deadline checks it feeds, run hourly by
// .github/workflows/deadline-buffer-synthetic.yml. It is SYNTHETIC traffic: every request comes from
// this script, against a backend on the runner and its disposable `tofly_perf` database. The
// backend it calls reports to Sentry under the environment `synthetic`, so these spans never mix
// with staging's real ones.
//
// Each run, in this order, with 1–5 s between requests:
//   * reads   GET /deadline-buffer, as the Super Admin and a plain Admin (8–15 + 3–6 of them);
//   * save    PUT the current buffer unchanged (outcome "unchanged");
//   * invalid PUT 0 and PUT 15 (both 422, nothing saved);
//   * create  POST /contents with a valid, a too-early and a too-late deadline (201, 422, 422);
//   * edit    PATCH /contents/:id with a valid, a too-early and a too-late deadline (200, 422, 422);
//   * save    PUT a different buffer from 1 to 14 (outcome "changed"), a few reads, then PUT the
//             previous value back (changed again), so every run starts from the same setting.
// Any unexpected status fails the run, and the Sentry Cron Monitor records it as failed.
//
// The whole run is wrapped in a Sentry Cron Monitor check-in (in_progress, then ok or error).
// A run that never starts sends nothing, and Sentry marks that slot as missed.
//
// It lives outside backend/ on purpose: a push to main that touches backend/** deploys
// production (backend.yml), and this check must be able to land on main without one. The
// workflow copies it into a staging checkout's backend/synthetic/ and runs it from there, so
// `@sentry/nestjs` resolves from the backend's node_modules.
//
//   BASE_URL=http://127.0.0.1:3101 FRONTEND_URL=http://localhost:3000 SESSIONS_FILE=/tmp/k6-sessions.json \
//   CONTRACT="<id> <start> <end>" SENTRY_DSN=... SENTRY_ENVIRONMENT=synthetic \
//     node synthetic/deadline-buffer.scenario.mjs

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Sentry from '@sentry/nestjs';

const MONITOR_SLUG = 'deadline-buffer-synthetic';
// Minute 17 of every hour, UTC: GitHub delays top-of-the-hour schedules most.
const SCHEDULE = '17 * * * *';
const MIN_BUFFER = 1;
const MAX_BUFFER = 14;

function fail(message) {
  console.error(`deadline-buffer synthetic: ${message}`);
  process.exit(1);
}

/** Every reason this must not run, checked before a single request leaves. */
export function refusal(env) {
  let base;
  try {
    base = new URL(env.BASE_URL ?? '');
  } catch {
    return 'BASE_URL is not a URL';
  }
  if (!['127.0.0.1', 'localhost'].includes(base.hostname)) {
    return `BASE_URL points at ${base.hostname}: only a backend on this machine, never staging or production`;
  }
  if (!env.SESSIONS_FILE) return 'SESSIONS_FILE is not set';
  if (!env.FRONTEND_URL) {
    return 'FRONTEND_URL is not set: writes carry the Origin the frontend would, as assertSameOrigin expects';
  }
  if (
    !/^[0-9a-f-]{36} \d{4}-\d{2}-\d{2} \d{4}-\d{2}-\d{2}$/.test(
      env.CONTRACT ?? '',
    )
  ) {
    return 'CONTRACT must be "<contract id> <start day> <end day>" from seed-deadline-buffer.sql';
  }
  if (env.SENTRY_ENVIRONMENT !== 'synthetic') {
    return 'SENTRY_ENVIRONMENT must be "synthetic", so this traffic is never taken for real use';
  }
  return null;
}

const randomInt = (min, max) =>
  min + Math.floor(Math.random() * (max - min + 1));
const pause = () =>
  new Promise((done) => setTimeout(done, randomInt(1000, 5000)));

function shift(day, days) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Today in Jakarta, the day the backend judges deadlines by. */
function jakartaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(
    new Date(),
  );
}

export function createRun({
  baseUrl,
  origin,
  cookieName,
  superAdmin,
  admin,
  contract,
  log,
}) {
  const tally = new Map();
  const as = (session) => ({ cookie: `${cookieName}=${session}` });

  async function call(
    label,
    method,
    path,
    { session = superAdmin, body, expect },
  ) {
    await pause();
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...as(session),
        // A write carries what the browser sends from the frontend: assertSameOrigin checks both.
        ...(method === 'GET'
          ? {}
          : {
              origin,
              'sec-fetch-site': 'same-origin',
              'content-type': 'application/json',
            }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const key = `${label} ${response.status}`;
    tally.set(key, (tally.get(key) ?? 0) + 1);
    if (response.status !== expect) {
      throw new Error(`${label}: expected ${expect}, got ${response.status}`);
    }
    return response.status === 204 ? null : response.json();
  }

  const read = (session = superAdmin) =>
    call(
      session === admin ? 'read (admin)' : 'read (super admin)',
      'GET',
      '/deadline-buffer',
      {
        session,
        expect: 200,
      },
    );
  const save = (label, bufferDays, expect) =>
    call(label, 'PUT', '/deadline-buffer', { body: { bufferDays }, expect });

  async function reads(superCount, adminCount) {
    const who = [
      ...Array(superCount).fill(superAdmin),
      ...Array(adminCount).fill(admin),
    ];
    who.sort(() => Math.random() - 0.5);
    for (const session of who) await read(session);
  }

  async function run() {
    const [contractId, , contractEnd] = contract.split(' ');

    await reads(randomInt(8, 15), randomInt(3, 6));
    const { bufferDays: start } = await read();

    await save('save unchanged', start, 200);
    await save('save invalid (0)', 0, 422);
    await save('save invalid (15)', 15, 422);

    // The window the backend draws: earliest = today + buffer (the contract has started),
    // latest = contract end − buffer. Each pick sits well inside its side, so a run that
    // crosses Jakarta midnight still gets the verdict it expects.
    const today = jakartaToday();
    const latest = shift(contractEnd, -start);
    const valid = () => shift(today, start + randomInt(5, 60));
    const tooEarly = () => shift(today, randomInt(0, start - 1));
    const tooLate = () => shift(latest, randomInt(2, 5));
    const content = (deadline) => ({
      contractId,
      type: 'specific',
      name: `Synthetic check ${new Date().toISOString()}`,
      brief: 'Synthetic monitoring content; not real work.',
      deadline,
    });

    const created = await call('create (valid)', 'POST', '/contents', {
      body: content(valid()),
      expect: 201,
    });
    await call('create (too early)', 'POST', '/contents', {
      body: content(tooEarly()),
      expect: 422,
    });
    await call('create (too late)', 'POST', '/contents', {
      body: content(tooLate()),
      expect: 422,
    });
    await reads(randomInt(1, 3), 0);

    const edit = (label, deadline, expect) =>
      call(label, 'PATCH', `/contents/${created.id}`, {
        body: { deadline },
        expect,
      });
    await edit('edit (valid)', valid(), 200);
    await edit('edit (too early)', tooEarly(), 422);
    await edit('edit (too late)', tooLate(), 422);

    let next = start;
    while (next === start) next = randomInt(MIN_BUFFER, MAX_BUFFER);
    await save('save changed', next, 200);
    await reads(randomInt(2, 4), randomInt(1, 2));
    await save('save changed (restore)', start, 200);
    const { bufferDays: end } = await read();
    if (end !== start) throw new Error(`buffer left at ${end}, not ${start}`);

    log(`buffer ${start} -> ${next} -> ${start}; today (Jakarta) ${today}`);
    return tally;
  }

  return { run, tally };
}

async function main() {
  const why = refusal(process.env);
  if (why) fail(why);
  if (!process.env.SENTRY_DSN) {
    fail(
      'SENTRY_DSN is not set: without it no check-in or span reaches Sentry',
    );
  }
  const sessions = JSON.parse(readFileSync(process.env.SESSIONS_FILE, 'utf8'));

  // This process only checks in; the backend sends the spans. No traces from here.
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT,
    tracesSampleRate: 0,
  });

  const { run, tally } = createRun({
    baseUrl: process.env.BASE_URL.replace(/\/$/, ''),
    origin: new URL(process.env.FRONTEND_URL).origin,
    cookieName: sessions.cookieName,
    superAdmin: sessions.superAdmin[0],
    admin: sessions.admin,
    contract: process.env.CONTRACT,
    log: (line) => console.log(line),
  });

  const startedAt = new Date().toISOString();
  let failure = null;
  try {
    await Sentry.withMonitor(MONITOR_SLUG, run, {
      schedule: { type: 'crontab', value: SCHEDULE },
      timezone: 'Etc/UTC',
      // GitHub may start a scheduled run late; a slot counts as missed only after 30 minutes.
      checkinMargin: 30,
      maxRuntime: 20,
      failureIssueThreshold: 2,
      recoveryThreshold: 1,
    });
  } catch (error) {
    failure = error;
  } finally {
    await Sentry.flush(5000);
  }

  // Counts and statuses only: never a session, a cookie or a response body.
  console.log(`started ${startedAt}, finished ${new Date().toISOString()}`);
  console.log('| Request | Status | Count |\n|---|---:|---:|');
  for (const [key, count] of [...tally].sort()) {
    const at = key.lastIndexOf(' ');
    console.log(`| ${key.slice(0, at)} | ${key.slice(at + 1)} | ${count} |`);
  }
  if (failure) fail(failure.message);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
