// Pure session helpers for the k6 runs. No `k6/...` import: the rule that decides whether a run
// has a usable session (and must therefore fail fast instead of measuring 401s) is unit-tested
// with plain Node.

/** The Cookie header a run carries for one session. */
export function cookieHeader(name, value) {
  return `${name}=${value}`;
}

/**
 * Whether a `GET /auth/session` answer is a session worth running on. A 200 that names no role
 * is as unusable as a 401: the run would measure the auth path, not the endpoint under test.
 */
export function sessionIsAlive(status, body) {
  if (status !== 200) return false;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return false;
  return typeof body.role === "string" && body.role !== "";
}
