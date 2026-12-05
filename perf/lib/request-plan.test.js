import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { joinUrl, requestDescriptor } from "./request-plan.js";

describe("a request the flows make", () => {
  it("joins the backend root and a path without a double slash", () => {
    assert.equal(joinUrl("http://127.0.0.1:3001", "/admin/dashboard"), "http://127.0.0.1:3001/admin/dashboard");
    assert.equal(joinUrl("http://127.0.0.1:3001/", "admin/dashboard"), "http://127.0.0.1:3001/admin/dashboard");
    assert.equal(joinUrl("http://127.0.0.1:3001/", "/admin/dashboard?range=3"), "http://127.0.0.1:3001/admin/dashboard?range=3");
    assert.equal(joinUrl("http://127.0.0.1:3001", "/"), "http://127.0.0.1:3001/");
  });

  it("carries endpoint and flow tags so the report can attribute every request", () => {
    const request = requestDescriptor({
      base: "http://127.0.0.1:3001",
      method: "GET",
      path: "/admin/dashboard",
      flow: "dashboard_admin",
      endpoint: "admin_dashboard",
      query: { range: 3 },
    });

    assert.equal(request.method, "GET");
    assert.equal(request.url, "http://127.0.0.1:3001/admin/dashboard?range=3");
    assert.deepEqual(request.tags, { flow: "dashboard_admin", endpoint: "admin_dashboard" });
  });

  it("encodes query values rather than trusting them raw", () => {
    const request = requestDescriptor({
      base: "http://x",
      method: "GET",
      path: "/contents",
      flow: "content_list",
      endpoint: "content_list",
      query: { q: "rangga pratama", page: 2 },
    });

    assert.ok(request.url.includes("q=rangga"));
    assert.ok(request.url.includes("page=2"));
    assert.ok(!request.url.includes(" "));
  });

  it("omits the query string when there are no params", () => {
    const request = requestDescriptor({
      base: "http://x",
      method: "GET",
      path: "/me/dashboard",
      flow: "dashboard_creator",
      endpoint: "creator_dashboard",
    });

    assert.equal(request.url, "http://x/me/dashboard");
  });
});
