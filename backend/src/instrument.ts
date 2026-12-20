import * as Sentry from '@sentry/nestjs';
import { nodeProfilingIntegration } from '@sentry/profiling-node';

// Imported first in main.ts so the whole boot path is instrumented. The DSN is injected by the
// platform; with no DSN the SDK is a no-op, which keeps tests and local runs quiet.
const isProduction = process.env.NODE_ENV === 'production';
const traceRate = isProduction ? 0.1 : 1.0;
// Cloud Scheduler's 08:00 email run (PBI-11). One request a day, so every run is kept.
const EMAIL_RUN_PATH = '/internal/email-run';

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  // NODE_ENV is "production" in every deployed image; the deploy names the environment.
  environment:
    process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
  integrations: [nodeProfilingIntegration()],
  tracesSampleRate: traceRate,
  // Sentry names a request span only "POST", so the rule reads url.path, which has no query string.
  // The email run is kept every time; every other trace keeps the rate above, or its caller's.
  tracesSampler: ({ attributes, inheritOrSampleWith }) =>
    attributes?.['url.path'] === EMAIL_RUN_PATH ? 1 : inheritOrSampleWith(traceRate),
  profileSessionSampleRate: isProduction ? 0.1 : 1.0,
  profileLifecycle: 'trace',
  // SDK v11 collects every body, cookie, header and query value by default. Ours carry one-time
  // login codes (POST /auth/email/verify), OAuth ?code=/?state=, what an admin searched for (?q=,
  // often a creator's name or email) and the session cookie, none of which may reach a third
  // party's logs. Errors and traces still arrive; only their payloads don't.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: {
      request: { deny: ['cookie', 'authorization'] },
      response: { deny: ['set-cookie'] },
    },
    httpBodies: [],
    urlQueryParams: { deny: ['code', 'state', 'token', 'email', 'q'] },
    databaseQueryData: false,
    stackFrameVariables: false,
  },
});
