import type { BrowserOptions } from "@sentry/nextjs";

/**
 * What the Sentry SDKs may record. Version 11 records every body, cookie, header and query value
 * by default. Ours carry the one-time login code (POST /api/auth/email/verify), OAuth ?code= and
 * ?state=, what an admin searched for (?q= in every list's URL, often a creator's name or email)
 * and the session cookie, so all three runtimes (browser, Node server, edge) share this one
 * setting: errors, traces and replays still arrive, their payloads do not.
 */
export const SENTRY_DATA_COLLECTION: NonNullable<BrowserOptions["dataCollection"]> = {
  userInfo: false,
  cookies: false,
  httpHeaders: {
    request: { deny: ["cookie", "authorization"] },
    response: { deny: ["set-cookie"] },
  },
  httpBodies: [],
  urlQueryParams: { deny: ["code", "state", "token", "email", "q"] },
  databaseQueryData: false,
  stackFrameVariables: false,
};
