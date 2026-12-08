import { getActiveSpan, startSpan } from '@sentry/nestjs';
import {
  errorType,
  logEvent,
  traced,
  type OperationEvent,
} from './operation-telemetry.js';
import { markSpan } from './security-events.js';

// Mock the SDK: the test checks what we hand Sentry, not that a span leaves the machine.
const span = { setAttributes: vi.fn() };
vi.mock('@sentry/nestjs', () => ({
  getActiveSpan: vi.fn(() => span),
  startSpan: vi.fn((_options: unknown, work: () => unknown) => work()),
}));

const EVENT: OperationEvent = {
  severity: 'INFO',
  message: 'Something finished',
  event: 'thing.operation.completed',
  component: 'thing',
  operation: 'update',
  outcome: 'changed',
  durationMs: 1.5,
};

function written(write: { mock: { calls: unknown[][] } }): unknown[] {
  return write.mock.calls.map(([line]) => JSON.parse(String(line)));
}

describe('operation telemetry', () => {
  let write: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  describe('logEvent', () => {
    // Cloud Run hands each stdout line to Cloud Logging and reads severity and message from JSON.
    it('writes one JSON line labelled with the deployed environment', () => {
      vi.stubEnv('SENTRY_ENVIRONMENT', 'staging');

      logEvent(EVENT);

      expect(write).toHaveBeenCalledOnce();
      expect(String(write.mock.calls[0][0])).toMatch(/^\{.*\}\n$/);
      expect(written(write)).toEqual([{ ...EVENT, environment: 'staging' }]);
    });

    it('falls back to NODE_ENV, then development, as instrument.ts does', () => {
      vi.stubEnv('SENTRY_ENVIRONMENT', '');
      vi.stubEnv('NODE_ENV', 'production');
      logEvent(EVENT);
      vi.stubEnv('NODE_ENV', '');
      logEvent(EVENT);

      expect(written(write)).toEqual([
        expect.objectContaining({ environment: 'production' }),
        expect.objectContaining({ environment: 'development' }),
      ]);
    });

    // A log line is never worth a failed request.
    it('swallows a failing stdout', () => {
      write.mockImplementation(() => {
        throw new Error('EPIPE');
      });

      expect(() => logEvent(EVENT)).not.toThrow();
    });
  });

  describe('errorType', () => {
    // A message can quote an email or a value; a class name cannot.
    it('keeps only the class name of an error', () => {
      expect(errorType(new TypeError('gunta@tofly.id not found'))).toBe(
        'TypeError',
      );
    });

    it('answers unknown for a thrown value that is not an Error', () => {
      expect(errorType('connection reset')).toBe('unknown');
    });

    it('answers unknown for a name that is not a plain identifier', () => {
      const error = new Error('x');
      error.name = 'gunta@tofly.id';

      expect(errorType(error)).toBe('unknown');
    });
  });

  describe('markSpan', () => {
    it('labels the active span', () => {
      markSpan({ 'monitoring.outcome': 'success' });

      expect(span.setAttributes).toHaveBeenCalledWith({
        'monitoring.outcome': 'success',
      });
    });

    it('does nothing outside a span', () => {
      vi.mocked(getActiveSpan).mockReturnValueOnce(undefined);

      expect(() => markSpan({ 'monitoring.outcome': 'success' })).not.toThrow();
    });

    it('swallows a failing SDK', () => {
      span.setAttributes.mockImplementationOnce(() => {
        throw new Error('sdk broke');
      });

      expect(() => markSpan({ 'monitoring.outcome': 'success' })).not.toThrow();
    });
  });

  describe('traced', () => {
    const attributes = {
      'monitoring.component': 'thing',
      'monitoring.operation': 'update',
    };

    it('runs the work in one span and labels how it ended', async () => {
      const completed = vi.fn();

      const result = await traced('thing.update', attributes, async () => 42, {
        outcome: (value) => (value === 42 ? 'changed' : 'unchanged'),
        completed,
      });

      expect(result).toBe(42);
      expect(startSpan).toHaveBeenCalledExactlyOnceWith(
        { name: 'thing.update', op: 'function', attributes },
        expect.any(Function),
      );
      expect(span.setAttributes).toHaveBeenCalledWith({
        'monitoring.outcome': 'changed',
      });
      expect(completed).toHaveBeenCalledExactlyOnceWith(
        'changed',
        expect.any(Number),
      );
    });

    it('calls the outcome success when none is given', async () => {
      await traced('thing.read', attributes, async () => 'x');

      expect(span.setAttributes).toHaveBeenCalledWith({
        'monitoring.outcome': 'success',
      });
    });

    // The caller sees the very error the work threw, never a telemetry one.
    it('labels a failure with the error class and rethrows the original error', async () => {
      const failed = vi.fn();
      const completed = vi.fn();
      const original = new RangeError('holds 99 for gunta@tofly.id');

      const run = traced(
        'thing.update',
        attributes,
        async () => {
          throw original;
        },
        { failed, completed },
      );

      await expect(run).rejects.toBe(original);
      expect(span.setAttributes).toHaveBeenCalledWith({
        'monitoring.outcome': 'error',
        'monitoring.error_type': 'RangeError',
      });
      expect(failed).toHaveBeenCalledExactlyOnceWith(
        'RangeError',
        expect.any(Number),
      );
      expect(completed).not.toHaveBeenCalled();
    });

    it('measures the duration in milliseconds to one decimal', async () => {
      const completed = vi.fn();
      const now = vi
        .spyOn(performance, 'now')
        .mockReturnValueOnce(100)
        .mockReturnValueOnce(112.44);

      await traced('thing.read', attributes, async () => 1, { completed });

      expect(completed).toHaveBeenCalledWith('success', 12.4);
      now.mockRestore();
    });

    // Telemetry that breaks must not change what the caller gets back, nor which error it sees.
    it('keeps the result and the error when a settle callback throws', async () => {
      const broken = () => {
        throw new Error('telemetry broke');
      };

      await expect(
        traced('thing.read', attributes, async () => 7, {
          completed: broken,
          outcome: () => {
            throw new Error('outcome broke');
          },
        }),
      ).resolves.toBe(7);

      const original = new Error('db down');
      await expect(
        traced(
          'thing.read',
          attributes,
          async () => {
            throw original;
          },
          { failed: broken },
        ),
      ).rejects.toBe(original);
    });
  });
});
