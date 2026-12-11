import {
  captureRouterTransitionStart,
  feedbackIntegration,
  init,
  replayIntegration,
} from "@sentry/nextjs";

// Import-time SDK wiring: mock the SDK so the test sees the options we pass, not real events.
vi.mock("@sentry/nextjs", () => ({
  init: vi.fn(),
  replayIntegration: vi.fn(() => "replay"),
  feedbackIntegration: vi.fn(() => "feedback"),
  captureRouterTransitionStart: vi.fn(),
}));

const DSN = "https://public@example.invalid/1";

async function loadClient() {
  vi.resetModules();
  return import("./instrumentation-client");
}

describe("instrumentation-client", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("captures every trace and both replay kinds in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);

    const client = await loadClient();

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: DSN,
        tracesSampleRate: 1.0,
        integrations: ["replay"],
        replaysSessionSampleRate: 0.1,
        replaysOnErrorSampleRate: 1.0,
      }),
    );
    expect(replayIntegration).toHaveBeenCalledOnce();
    expect(client.onRouterTransitionStart).toBe(captureRouterTransitionStart);
  });

  // The Content-Security-Policy has no connect-src, so the browser may only call our own origin.
  it("sends every event through our own server, so the CSP stays closed to other hosts", async () => {
    await loadClient();

    expect(init).toHaveBeenCalledWith(expect.objectContaining({ tunnel: true }));
  });

  // NODE_ENV is "production" in every image, so it cannot tell staging from production.
  it("labels events with the environment the image was built for", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_ENVIRONMENT", "staging");

    await loadClient();

    expect(init).toHaveBeenCalledWith(expect.objectContaining({ environment: "staging" }));
  });

  // Docker passes an unset build arg on as an empty string, not as undefined.
  it.each(["", undefined])("falls back to NODE_ENV when the label is %o", async (label) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_ENVIRONMENT", label);

    await loadClient();

    expect(init).toHaveBeenCalledWith(expect.objectContaining({ environment: "development" }));
  });

  it("adds no feedback button to the pages: no PBI asks for one", async () => {
    await loadClient();

    expect(feedbackIntegration).not.toHaveBeenCalled();
  });

  it("samples traces at 10% in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);

    await loadClient();

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn: DSN, tracesSampleRate: 0.1 }),
    );
  });
  // The browser posts the one-time login code to /api/auth/email/verify; a span or breadcrumb of
  // that fetch must not carry its body, and page URLs must not carry ?code= or ?email=.
  it("records no request bodies, cookies or codes from the browser", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);

    await loadClient();

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({
        dataCollection: expect.objectContaining({
          userInfo: false,
          cookies: false,
          httpBodies: [],
          urlQueryParams: { deny: ["code", "state", "token", "email", "q"] },
        }),
      }),
    );
  });

  // A page load records the page URL, and every list keeps its search in it
  // (/admin/creators?q=nadia), so what an admin searched for is filtered like ?email= is.
  it("keeps what an admin searched for (?q=) out of page URLs", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);

    await loadClient();

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({
        dataCollection: expect.objectContaining({
          urlQueryParams: { deny: expect.arrayContaining(["q"]) },
        }),
      }),
    );
  });
});
