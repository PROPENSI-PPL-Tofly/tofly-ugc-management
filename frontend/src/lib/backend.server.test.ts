const { sessionCookies, incoming } = vi.hoisted(() => ({
  sessionCookies: [] as { name: string; value: string }[],
  // The headers the browser sent with the server action's own POST.
  incoming: { current: {} as Record<string, string> },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ getAll: () => sessionCookies })),
  headers: vi.fn(async () => new Headers(incoming.current)),
}));

import { backendDelete, backendPatch, backendPostForm, backendPut } from "./backend.server";

const PATH = "/invoices/11111111-1111-4111-8111-111111111111/payment-proof";

function proofForm(): FormData {
  const form = new FormData();
  form.set("file", new File(["%PDF-1.7"], "bukti.pdf", { type: "application/pdf" }));
  return form;
}

describe("backendPostForm", () => {
  beforeEach(() => {
    vi.stubEnv("BACKEND_URL", "http://localhost:3001");
    sessionCookies.push({ name: "__session", value: "abc" });
    incoming.current = { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 201 }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionCookies.length = 0;
    incoming.current = {};
  });

  it("posts the form to the backend path, never from a cache", async () => {
    const form = proofForm();

    await backendPostForm(PATH, form);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      `http://localhost:3001${PATH}`,
      expect.objectContaining({ method: "POST", cache: "no-store", body: form }),
    );
  });

  it("carries the browser's session and its origin headers, as the JSON post does", async () => {
    await backendPostForm(PATH, proofForm());

    const [, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(init?.headers).toEqual({
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
      cookie: "__session=abc",
    });
  });

  it("leaves the content type to fetch, so the multipart boundary is its own", async () => {
    await backendPostForm(PATH, proofForm());

    const [, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(Object.keys(init?.headers ?? {})).not.toContain("content-type");
  });

  it("joins a backend address that ends in a slash without doubling it", async () => {
    vi.stubEnv("BACKEND_URL", "http://localhost:3001/");

    await backendPostForm(PATH, proofForm());

    expect(vi.mocked(globalThis.fetch).mock.calls[0][0]).toBe(`http://localhost:3001${PATH}`);
  });

  it("refuses to send anything when the backend address is not configured", async () => {
    vi.stubEnv("BACKEND_URL", "");

    await expect(backendPostForm(PATH, proofForm())).rejects.toThrow("BACKEND_URL is not configured");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe("backendDelete", () => {
  const ACCOUNT = "/me/social-accounts/tiktok";

  beforeEach(() => {
    vi.stubEnv("BACKEND_URL", "http://localhost:3001");
    sessionCookies.push({ name: "__session", value: "abc" });
    incoming.current = { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionCookies.length = 0;
    incoming.current = {};
  });

  it("deletes the backend path, never from a cache, with no body", async () => {
    const response = await backendDelete(ACCOUNT);

    const [url, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(url).toBe(`http://localhost:3001${ACCOUNT}`);
    expect(init).toMatchObject({ method: "DELETE", cache: "no-store" });
    expect(init?.body).toBeUndefined();
    expect(response.status).toBe(204);
  });

  // A state change: the backend refuses it without the browser's own origin (assertSameOrigin).
  it("carries the browser's session and its origin headers, as the posts do", async () => {
    await backendDelete(ACCOUNT);

    const [, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(init?.headers).toEqual({
      cookie: "__session=abc",
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
    });
  });

  it("sends no cookie header when the browser has no session", async () => {
    sessionCookies.length = 0;

    await backendDelete(ACCOUNT);

    const [, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(init?.headers).not.toHaveProperty("cookie");
  });

  it("refuses to send anything when the backend address is not configured", async () => {
    vi.stubEnv("BACKEND_URL", "");

    await expect(backendDelete(ACCOUNT)).rejects.toThrow("BACKEND_URL is not configured");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

// PBI-32 (32.4): "Ubah" on an adjustment sends its new amount and reason as a PATCH.
describe("backendPatch", () => {
  const ADJUSTMENT = "/invoices/11111111-1111-4111-8111-111111111111/adjustments/22222222-2222-4222-8222-222222222222";

  beforeEach(() => {
    vi.stubEnv("BACKEND_URL", "http://localhost:3001/");
    sessionCookies.push({ name: "__session", value: "abc" });
    incoming.current = { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionCookies.length = 0;
    incoming.current = {};
  });

  it("patches the backend path with a JSON body, never from a cache", async () => {
    await backendPatch(ADJUSTMENT, { amount: 150000, reason: "Koreksi" });

    const [url, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(url).toBe(`http://localhost:3001${ADJUSTMENT}`);
    expect(init).toMatchObject({
      method: "PATCH",
      cache: "no-store",
      body: JSON.stringify({ amount: 150000, reason: "Koreksi" }),
    });
  });

  // A state change: the backend refuses it without the browser's own origin (assertSameOrigin).
  it("carries the browser's session, its origin headers and the JSON content type", async () => {
    await backendPatch(ADJUSTMENT, {});

    const [, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(init?.headers).toEqual({
      "content-type": "application/json",
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
      cookie: "__session=abc",
    });
  });

  it("refuses to send anything when the backend address is not configured", async () => {
    vi.stubEnv("BACKEND_URL", "");

    await expect(backendPatch(ADJUSTMENT, {})).rejects.toThrow("BACKEND_URL is not configured");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

// PBI-32 (32.3): "Ubah Nominal" on a penalty or bonus line sends its new amount as a PUT (32.1).
describe("backendPut", () => {
  const LINE =
    "/invoices/11111111-1111-4111-8111-111111111111/lines/penalty/33333333-3333-4333-8333-333333333333";

  beforeEach(() => {
    vi.stubEnv("BACKEND_URL", "http://localhost:3001/");
    sessionCookies.push({ name: "__session", value: "abc" });
    incoming.current = { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    sessionCookies.length = 0;
    incoming.current = {};
  });

  it("puts the JSON body to the backend path, never from a cache", async () => {
    await backendPut(LINE, { amount: 0, reason: "Konten sudah dikirim" });

    const [url, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(url).toBe(`http://localhost:3001${LINE}`);
    expect(init).toMatchObject({
      method: "PUT",
      cache: "no-store",
      body: JSON.stringify({ amount: 0, reason: "Konten sudah dikirim" }),
    });
  });

  // A state change: the backend refuses it without the browser's own origin (assertSameOrigin).
  it("carries the browser's session, its origin headers and the JSON content type", async () => {
    await backendPut(LINE, {});

    const [, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(init?.headers).toEqual({
      "content-type": "application/json",
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
      cookie: "__session=abc",
    });
  });

  it("refuses to send anything when the backend address is not configured", async () => {
    vi.stubEnv("BACKEND_URL", "");

    await expect(backendPut(LINE, {})).rejects.toThrow("BACKEND_URL is not configured");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
