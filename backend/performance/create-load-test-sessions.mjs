// Real Super Admin sessions for the k6 load test (docs/perf/audit-logs-load-testing.md).
//
// Nothing here bypasses a guard. It boots the backend's own SessionModule from the compiled app
// (dist/), so every session is made by AppSessionService.start() exactly as sign-in makes one, the
// same way test/sessions.ts signs e2e requests in. k6 then sends each session's cookie, and every
// request walks the real path: AdminGuard -> AppSessionService.authenticate() (session row lookup,
// idle-expiry update) -> the whitelist (ACCESS_CHECK.resolveUser) -> SuperAdminGuard's role check.
//
// It writes, and only to the disposable `tofly_perf` database:
//   * one synthetic Super Admin and one synthetic plain Admin (@perf.tofly.invalid), upserted;
//   * SESSION_COUNT sessions for the Super Admin (one per k6 virtual user) and one for the Admin,
//     which k6 uses to prove a non-Super Admin is still refused (403).
// The cookies go to SESSIONS_FILE (mode 600), which must lie outside the repository: they are
// bearer credentials for this throwaway database and are never committed or uploaded.
//
//   npm run build
//   DATABASE_URL=postgresql://tofly_app:tofly_app@localhost:5432/tofly_perf \
//   DIRECT_URL=$DATABASE_URL SESSION_COUNT=30 SESSIONS_FILE=/tmp/k6-sessions.json \
//     node performance/create-load-test-sessions.mjs

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SUPER_ADMIN_EMAIL = 'perf-super-admin@perf.tofly.invalid';
const ADMIN_EMAIL = 'perf-admin@perf.tofly.invalid';
const PERF_DATABASE = 'tofly_perf';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

function fail(message) {
  console.error(`create-load-test-sessions: ${message}`);
  process.exit(1);
}

/** Every reason this must not run, checked before the app (and its database pool) starts. */
export function refusal(env) {
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production';
  if (env.DEV_AUTH_ENABLED === 'true') {
    return 'DEV_AUTH_ENABLED=true would let k6 skip the session and whitelist checks it measures';
  }
  let database;
  try {
    database = new URL(env.DATABASE_URL ?? '').pathname.replace(/^\//, '');
  } catch {
    return 'DATABASE_URL is not a URL';
  }
  if (database !== PERF_DATABASE) {
    return `DATABASE_URL names "${database}", not the disposable ${PERF_DATABASE} database`;
  }
  const count = Number(env.SESSION_COUNT ?? '30');
  if (!Number.isInteger(count) || count < 1 || count > 500) {
    return 'SESSION_COUNT must be a whole number from 1 to 500';
  }
  if (!env.SESSIONS_FILE) return 'SESSIONS_FILE is not set';
  const inRepo = relative(repoRoot, resolve(env.SESSIONS_FILE));
  if (
    !inRepo.startsWith('..') &&
    !inRepo.startsWith('/') &&
    !/^[a-z]:/i.test(inRepo)
  ) {
    return 'SESSIONS_FILE must lie outside the repository (it holds session cookies)';
  }
  return null;
}

async function main() {
  const why = refusal(process.env);
  if (why) fail(why);
  const count = Number(process.env.SESSION_COUNT ?? '30');

  const dist = resolve(here, '..', 'dist');
  const { NestFactory } = await import('@nestjs/core');
  const { SessionModule } = await import(
    pathToFileURL(resolve(dist, 'auth/session/session.module.js')).href
  );
  const { AppSessionService } = await import(
    pathToFileURL(resolve(dist, 'auth/session/session.service.js')).href
  );
  const { ACCESS_CHECK } = await import(
    pathToFileURL(resolve(dist, 'auth/session/access-check.js')).href
  );
  const { PrismaService } = await import(
    pathToFileURL(resolve(dist, 'prisma/prisma.service.js')).href
  );

  const app = await NestFactory.createApplicationContext(SessionModule, {
    logger: ['error', 'warn'],
  });
  try {
    const prisma = app.get(PrismaService);
    const [{ db }] = await prisma.$queryRaw`select current_database() as db`;
    if (db !== PERF_DATABASE) fail(`connected to ${db}, not ${PERF_DATABASE}`);

    const upsertAdmin = (email, adminRole, name) =>
      prisma.users.upsert({
        where: { email },
        create: {
          email,
          is_admin: true,
          admin_role: adminRole,
          name,
          is_active: true,
        },
        update: {
          is_admin: true,
          admin_role: adminRole,
          name,
          is_active: true,
        },
        select: { id: true },
      });
    const superAdmin = await upsertAdmin(
      SUPER_ADMIN_EMAIL,
      'super_admin',
      'Perf Super Admin',
    );
    const admin = await upsertAdmin(ADMIN_EMAIL, 'admin', 'Perf Admin Biasa');

    // The whitelist must answer as the guards will on every request.
    const access = app.get(ACCESS_CHECK);
    const asSuper = await access.resolveUser(superAdmin.id);
    const asAdmin = await access.resolveUser(admin.id);
    if (asSuper?.role !== 'admin' || asSuper.adminRole !== 'super_admin') {
      fail(
        'the whitelist does not resolve the synthetic Super Admin as super_admin',
      );
    }
    if (asAdmin?.role !== 'admin' || asAdmin.adminRole !== 'admin') {
      fail(
        'the whitelist does not resolve the synthetic Admin as a plain admin',
      );
    }

    // As test/sessions.ts: start() sets the cookie on a response; only the returned id is kept.
    const sessions = app.get(AppSessionService);
    const noResponse = { cookie: () => undefined };
    const start = async (userId) =>
      (await sessions.start(noResponse, { userId, role: 'admin' })).id;

    const superAdminSessions = [];
    for (let i = 0; i < count; i++) {
      superAdminSessions.push(await start(superAdmin.id));
    }
    const adminSession = await start(admin.id);
    if (new Set(superAdminSessions).size !== count)
      fail('session ids are not distinct');

    const file = resolve(process.env.SESSIONS_FILE);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({
        cookieName: sessions.cookieName(),
        superAdmin: superAdminSessions,
        admin: adminSession,
      }),
      { mode: 0o600 },
    );
    // Counts only: the ids themselves never reach a log.
    console.log(
      `created ${count} Super Admin sessions and 1 Admin session in ${PERF_DATABASE}; ` +
        `whitelist: super_admin + admin confirmed`,
    );
  } finally {
    await app.close();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
