import * as Sentry from "@sentry/nextjs";

import { SENTRY_DATA_COLLECTION } from "@/lib/sentry-data-collection";

// Public DSN by design: the browser needs it, no secret is embedded here.
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // NODE_ENV is "production" in every image; this names the environment the image was built for.
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
  // Events go to our own server, which forwards them: the Content-Security-Policy lets the browser
  // call no other host, and this keeps it that way. Served in sentry.server.config.ts.
  tunnel: true,
  // No bodies, cookies or login codes: see sentry-data-collection.ts.
  dataCollection: SENTRY_DATA_COLLECTION,
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,
  integrations: [Sentry.replayIntegration()],
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
