import { init, serveTunnelIntegration } from "@sentry/nextjs";

// These files call Sentry.init at import time. Mock the SDK so the test measures our configuration
// (DSN + sample rate) rather than sending events.
vi.mock("@sentry/nextjs", () => ({
  init: vi.fn(),
  serveTunnelIntegration: vi.fn(() => "serve-tunnel"),
}));

const DSN = "https://public@example.invalid/1";

const CONFIGS = [
  ["server", "./sentry.server.config"],
  ["edge", "./sentry.edge.config"],
] as const;

describe("Sentry server/edge boot configs", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it.each(CONFIGS)("%s config captures every trace in development", async (_name, path) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    vi.resetModules();

    await import(path);

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn: DSN, tracesSampleRate: 1.0 }),
    );
  });

  it.each(CONFIGS)("%s config samples 10% of traces in production", async (_name, path) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    vi.resetModules();

    await import(path);

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn: DSN, tracesSampleRate: 0.1 }),
    );
  });

  it.each(CONFIGS)("%s config labels events with the environment of the image", async (_name, path) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_ENVIRONMENT", "staging");
    vi.resetModules();

    await import(path);

    expect(init).toHaveBeenCalledWith(expect.objectContaining({ environment: "staging" }));
  });

  it.each(CONFIGS)("%s config falls back to NODE_ENV when the label is empty", async (_name, path) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_ENVIRONMENT", "");
    vi.resetModules();

    await import(path);

    expect(init).toHaveBeenCalledWith(expect.objectContaining({ environment: "development" }));
  });

  // The Node server proxies /api/* to the backend, so POST /api/auth/email/verify passes through
  // it with an email and its one-time login code. SDK v11 records every body, cookie and query
  // value by default; none of them may reach a third party's logs.
  it.each(CONFIGS)("%s config sends no bodies, cookies, local variables or OAuth codes", async (_name, path) => {
    vi.resetModules();

    await import(path);

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({
        dataCollection: {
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
        },
      }),
    );
  });

  it("answers the browser's tunnel on the Node server, for our own DSN only", async () => {
    vi.resetModules();

    await import("./sentry.server.config");

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ integrations: ["serve-tunnel"] }),
    );
    // No allowedDsns: the SDK then forwards to the server's own DSN and refuses any other.
    expect(serveTunnelIntegration).toHaveBeenCalledExactlyOnceWith();
  });
});
