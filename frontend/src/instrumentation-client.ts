import * as Sentry from "@sentry/nextjs";

// Public DSN by design: the browser needs it, no secret is embedded here.
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // Events go to our own server, which forwards them: the Content-Security-Policy lets the browser
  // call no other host, and this keeps it that way. Served in sentry.server.config.ts.
  tunnel: true,
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,
  integrations: [
    Sentry.replayIntegration(),
    Sentry.feedbackIntegration({ colorScheme: "system" }),
  ],
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
