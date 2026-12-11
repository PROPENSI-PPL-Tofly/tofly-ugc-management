import { init } from '@sentry/nestjs';
import { nodeProfilingIntegration } from '@sentry/profiling-node';

// The boot file calls Sentry.init at import time. Mock the SDK so importing it here exercises
// only our wiring — which DSN, which sample rates, which integration — without sending events.
vi.mock('@sentry/nestjs', () => ({ init: vi.fn() }));
vi.mock('@sentry/profiling-node', () => ({
  nodeProfilingIntegration: vi.fn(() => 'profiling-integration'),
}));

const DSN = 'https://public@example.invalid/1';

async function loadInstrument() {
  vi.resetModules();
  await import('./instrument.js');
}

describe('instrument.ts — Sentry boot wiring', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('samples everything with profiling in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('SENTRY_DSN', DSN);

    await loadInstrument();

    expect(nodeProfilingIntegration).toHaveBeenCalledOnce();
    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: DSN,
        environment: 'development',
        tracesSampleRate: 1.0,
        profileSessionSampleRate: 1.0,
        profileLifecycle: 'trace',
        integrations: ['profiling-integration'],
      }),
    );
  });

  it('samples lightly in production to protect the quota', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SENTRY_DSN', DSN);

    await loadInstrument();

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'production',
        tracesSampleRate: 0.1,
        profileSessionSampleRate: 0.1,
      }),
    );
  });

  // Both deployed images run with NODE_ENV=production, so it cannot tell staging from production.
  it('labels events with the environment it was deployed to', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SENTRY_ENVIRONMENT', 'staging');

    await loadInstrument();

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ environment: 'staging', tracesSampleRate: 0.1 }),
    );
  });

  it('falls back to NODE_ENV when the label is empty', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SENTRY_ENVIRONMENT', '');

    await loadInstrument();

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ environment: 'production' }),
    );
  });

  it('stays a no-op when no DSN is configured', async () => {
    vi.stubEnv('SENTRY_DSN', undefined as unknown as string);

    await loadInstrument();

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn: undefined }),
    );
  });

  // POST /auth/email/verify carries an email and its one-time login code; the OAuth callbacks
  // carry ?code= and ?state=; every admin request carries the session cookie. None of it may
  // leave for a third party, so the SDK's collect-everything defaults are switched off here.
  it('never sends bodies, query data, local variables, cookies or OAuth codes', async () => {
    vi.stubEnv('SENTRY_DSN', DSN);

    await loadInstrument();

    const options = vi.mocked(init).mock.calls[0][0]!;
    expect(options.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: {
        request: { deny: ['cookie', 'authorization'] },
        response: { deny: ['set-cookie'] },
      },
      httpBodies: [],
      urlQueryParams: { deny: ['code', 'state', 'token', 'email', 'q'] },
      databaseQueryData: false,
      stackFrameVariables: false,
    });
  });

  // Every list's search box sends what the admin typed as ?q=: a creator's name, an email, a
  // content title. A request span keeps its URL, so the search goes the way of ?code= and ?email=.
  it('keeps what an admin searched for (?q=) out of Sentry', async () => {
    vi.stubEnv('SENTRY_DSN', DSN);

    await loadInstrument();

    const options = vi.mocked(init).mock.calls[0][0]!;
    expect(options.dataCollection?.urlQueryParams).toEqual({
      deny: expect.arrayContaining(['q']),
    });
  });

  // The 08:00 email run is one request a day, so it is kept every time: each run reaches Sentry
  // Performance instead of 1 in 10. Sentry names a request span only "POST", so the rule reads the
  // path, which never carries the query string.
  it('keeps every 08:00 email run in production, and samples every other request lightly', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    await loadInstrument();

    const { tracesSampler } = vi.mocked(init).mock.calls[0][0]!;
    const sample = (path: string) =>
      tracesSampler!({
        name: 'POST',
        attributes: { 'url.path': path },
        inheritOrSampleWith: (rate) => rate,
      });
    expect(sample('/internal/email-run')).toBe(1);
    expect(sample('/contents')).toBe(0.1);
    expect(sample('/internal/email-run/extra')).toBe(0.1);
  });

  it('keeps every request in development, the email run included', async () => {
    vi.stubEnv('NODE_ENV', 'development');

    await loadInstrument();

    const { tracesSampler } = vi.mocked(init).mock.calls[0][0]!;
    const sample = (path: string) =>
      tracesSampler!({ name: 'POST', attributes: { 'url.path': path }, inheritOrSampleWith: (rate) => rate });
    expect(sample('/internal/email-run')).toBe(1);
    expect(sample('/contents')).toBe(1);
  });

  it('labels the environment as development when NODE_ENV is unset', async () => {
    vi.stubEnv('NODE_ENV', undefined as unknown as string);

    await loadInstrument();

    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ environment: 'development', tracesSampleRate: 1.0 }),
    );
  });
});
