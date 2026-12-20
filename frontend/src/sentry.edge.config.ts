import * as Sentry from "@sentry/nextjs";

import { SENTRY_DATA_COLLECTION } from "@/lib/sentry-data-collection";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // NODE_ENV is "production" in every image; this names the environment the image was built for.
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
  // No bodies, cookies or login codes: see sentry-data-collection.ts.
  dataCollection: SENTRY_DATA_COLLECTION,
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,
});
