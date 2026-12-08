import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cookieHeader, sessionIsAlive } from "./auth.js";

describe("a load-test session", () => {
  it("builds the cookie header a run carries", () => {
    assert.equal(cookieHeader("__session", "opaque-id"), "__session=opaque-id");
    assert.equal(cookieHeader("__session", ""), "__session=");
  });

  it("counts a session alive only when the session endpoint names a role", () => {
    assert.equal(sessionIsAlive(200, { role: "admin" }), true);
    assert.equal(sessionIsAlive(200, { role: "super_admin" }), true);
  });

  it("treats a dead or absent session as unusable rather than running on", () => {
    assert.equal(sessionIsAlive(401, null), false);
    assert.equal(sessionIsAlive(403, { message: "no" }), false);
    // A 200 that names no role is not a session worth spending a run on.
    assert.equal(sessionIsAlive(200, {}), false);
    assert.equal(sessionIsAlive(200, null), false);
    assert.equal(sessionIsAlive(200, "not an object"), false);
  });
});
