import { captureMessage, getActiveSpan, startSpan } from '@sentry/nestjs';
import { reportDeadlineVerdict } from './deadline-buffer-telemetry.js';
import { DeadlineBufferService } from './deadline-buffer.service.js';

// What the Deadline Buffer hands Sentry and Cloud Logging (SCRUM-298 monitoring). The SDK is
// mocked and stdout is captured, so nothing leaves the machine.
const span = { setAttributes: vi.fn() };
vi.mock('@sentry/nestjs', () => ({
  captureMessage: vi.fn(),
  getActiveSpan: vi.fn(() => span),
  startSpan: vi.fn((_options: unknown, work: () => unknown) => work()),
}));

// Values that must never reach a span or a log line: who saved, the values, dates, ids.
const SUPER_ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001';
const SECRET_MESSAGE =
  'gunta@tofly.id session=s3ss10n contract 2026-12-31 creator bbbbbbbb-0000-4000-8000-000000000002';

const BUFFER_SPAN = { 'monitoring.component': 'deadline_buffer' };

describe('Deadline Buffer telemetry', () => {
  const calls: string[] = [];
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    deadline_buffer: { findUnique: vi.fn(), upsert: vi.fn() },
  };
  const prisma = {
    deadline_buffer: { findUnique: vi.fn() },
    // Records the commit, so a test can prove an event is written after it and not before.
    $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => {
      const result = await work(tx);
      calls.push('commit');
      return result;
    }),
  };
  const audit = {
    recordBy: vi.fn(async () => {
      calls.push('audit');
    }),
  };
  let service: DeadlineBufferService;
  let write: ReturnType<typeof vi.spyOn>;

  const events = (): Record<string, unknown>[] =>
    write.mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)));

  const spanNames = (): string[] =>
    vi.mocked(startSpan).mock.calls.map(([options]) => options.name);

  beforeEach(() => {
    vi.clearAllMocks();
    calls.length = 0;
    vi.stubEnv('SENTRY_ENVIRONMENT', 'staging');
    write = vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      calls.push('event');
      return true;
    });
    prisma.deadline_buffer.findUnique.mockResolvedValue({ buffer_days: 7 });
    tx.deadline_buffer.findUnique.mockResolvedValue({ buffer_days: 7 });
    service = new DeadlineBufferService(prisma as never, audit as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('current()', () => {
    // Reads sit on every scheduling path, so a successful one is a span only, never a log line.
    it('times a read as a span with a success outcome and logs nothing', async () => {
      expect(await service.current()).toBe(7);

      expect(startSpan).toHaveBeenCalledExactlyOnceWith(
        {
          name: 'deadline-buffer.current',
          op: 'function',
          attributes: { ...BUFFER_SPAN, 'monitoring.operation': 'read' },
        },
        expect.any(Function),
      );
      expect(span.setAttributes).toHaveBeenCalledWith({
        'monitoring.outcome': 'success',
      });
      expect(write).not.toHaveBeenCalled();
    });

    // A failed read blocks content create, edit and proposals for everyone: alert-worthy.
    it('logs a read failure by class only and rethrows the original error', async () => {
      const original = new Error(SECRET_MESSAGE);
      prisma.deadline_buffer.findUnique.mockRejectedValue(original);

      await expect(service.current()).rejects.toBe(original);

      expect(events()).toEqual([
        {
          severity: 'ERROR',
          message: 'Deadline buffer could not be read',
          event: 'deadline_buffer.operation.failed',
          component: 'deadline_buffer',
          operation: 'read',
          outcome: 'error',
          durationMs: expect.any(Number),
          errorType: 'Error',
          environment: 'staging',
        },
      ]);
      expect(span.setAttributes).toHaveBeenCalledWith({
        'monitoring.outcome': 'error',
        'monitoring.error_type': 'Error',
      });
    });

    it('counts a stored value outside 1-14 as a read failure', async () => {
      prisma.deadline_buffer.findUnique.mockResolvedValue({ buffer_days: 99 });

      await expect(service.current()).rejects.toThrow(/deadline_buffer/);

      expect(events()).toEqual([
        expect.objectContaining({ operation: 'read', outcome: 'error' }),
      ]);
      expect(JSON.stringify(events())).not.toContain('99');
    });
  });

  describe('view()', () => {
    it('answers what it did before, inside its own span around the read', async () => {
      expect(await service.view()).toEqual({ bufferDays: 7, min: 1, max: 14 });

      expect(spanNames()).toEqual([
        'deadline-buffer.view',
        'deadline-buffer.current',
      ]);
      expect(vi.mocked(startSpan).mock.calls[0][0].attributes).toEqual({
        ...BUFFER_SPAN,
        'monitoring.operation': 'view',
      });
      expect(write).not.toHaveBeenCalled();
    });

    // The read inside it already logged the failure: one failure, one line.
    it('rethrows a failed read with one failure event, not two', async () => {
      const original = new Error('connection lost');
      prisma.deadline_buffer.findUnique.mockRejectedValue(original);

      await expect(service.view()).rejects.toBe(original);

      expect(events()).toHaveLength(1);
    });
  });

  describe('replace()', () => {
    it('logs a change once, after the commit, and keeps the audit entry inside it', async () => {
      const saved = await service.replace(5, SUPER_ADMIN);

      expect(saved).toEqual({ bufferDays: 5, min: 1, max: 14 });
      expect(calls).toEqual(['audit', 'commit', 'event']);
      expect(audit.recordBy).toHaveBeenCalledOnce();
      expect(events()).toEqual([
        {
          severity: 'INFO',
          message: 'Deadline buffer saved',
          event: 'deadline_buffer.operation.completed',
          component: 'deadline_buffer',
          operation: 'update',
          outcome: 'changed',
          durationMs: expect.any(Number),
          environment: 'staging',
        },
      ]);
      expect(startSpan).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          name: 'deadline-buffer.replace',
          attributes: { ...BUFFER_SPAN, 'monitoring.operation': 'update' },
        }),
        expect.any(Function),
      );
      expect(span.setAttributes).toHaveBeenCalledWith({
        'monitoring.outcome': 'changed',
      });
    });

    it('logs an unchanged save, which writes no audit entry', async () => {
      const saved = await service.replace(7, SUPER_ADMIN);

      expect(saved).toEqual({ bufferDays: 7, min: 1, max: 14 });
      expect(audit.recordBy).not.toHaveBeenCalled();
      expect(calls).toEqual(['commit', 'event']);
      expect(events()).toEqual([
        expect.objectContaining({
          event: 'deadline_buffer.operation.completed',
          outcome: 'unchanged',
        }),
      ]);
    });

    // A rejected transaction committed nothing, so nothing may say it was saved.
    it('logs a failure, not a completion, when the transaction rejects', async () => {
      const original = new Error(SECRET_MESSAGE);
      audit.recordBy.mockRejectedValueOnce(original);

      await expect(service.replace(5, SUPER_ADMIN)).rejects.toBe(original);

      expect(calls).not.toContain('commit');
      expect(events()).toEqual([
        {
          severity: 'ERROR',
          message: 'Deadline buffer could not be saved',
          event: 'deadline_buffer.operation.failed',
          component: 'deadline_buffer',
          operation: 'update',
          outcome: 'error',
          durationMs: expect.any(Number),
          errorType: 'Error',
          environment: 'staging',
        },
      ]);
    });

    // Telemetry fails safe: a broken stdout or SDK never changes a save's result.
    it('saves and answers the same when stdout and the span both throw', async () => {
      write.mockImplementation(() => {
        throw new Error('EPIPE');
      });
      span.setAttributes.mockImplementation(() => {
        throw new Error('sdk broke');
      });

      expect(await service.replace(5, SUPER_ADMIN)).toEqual({
        bufferDays: 5,
        min: 1,
        max: 14,
      });
      expect(tx.deadline_buffer.upsert).toHaveBeenCalledOnce();
      expect(audit.recordBy).toHaveBeenCalledOnce();
      span.setAttributes.mockReset();
    });

    // Who saved and both values belong to audit_logs (Log Aktivitas) alone.
    it('puts no actor, value, date, email or error message in any event or span attribute', async () => {
      // A fixed clock, so a duration can never happen to spell a buffer value.
      vi.spyOn(performance, 'now').mockReturnValue(0);
      tx.deadline_buffer.findUnique.mockResolvedValue({ buffer_days: 13 });
      await service.replace(11, SUPER_ADMIN);
      audit.recordBy.mockRejectedValueOnce(new TypeError(SECRET_MESSAGE));
      await service.replace(12, SUPER_ADMIN).catch(() => undefined);
      prisma.deadline_buffer.findUnique.mockRejectedValue(
        new Error(SECRET_MESSAGE),
      );
      await service.view().catch(() => undefined);

      const sent = JSON.stringify([
        events(),
        vi.mocked(startSpan).mock.calls.map(([options]) => options),
        span.setAttributes.mock.calls,
      ]);
      for (const secret of [
        SUPER_ADMIN,
        'gunta@tofly.id',
        's3ss10n',
        '2026-12-31',
        'bbbbbbbb',
        ':11',
        ':12',
        ':13',
        'bufferDays',
      ]) {
        expect(sent).not.toContain(secret);
      }
      expect(events().map((event) => event.errorType)).toEqual([
        undefined,
        'TypeError',
        'Error',
      ]);

      // The Sentry change event names the Super Admin by internal id and nothing else.
      const reported = JSON.stringify(vi.mocked(captureMessage).mock.calls);
      expect(reported).toContain(SUPER_ADMIN);
      for (const secret of [
        'gunta@tofly.id',
        's3ss10n',
        '2026-12-31',
        'bbbbbbbb',
        ':11',
        ':12',
        ':13',
        'bufferDays',
      ]) {
        expect(reported).not.toContain(secret);
      }
    });
  });

  describe('reportDeadlineVerdict', () => {
    it('labels the request span with an accepted deadline but logs nothing', () => {
      reportDeadlineVerdict('valid');

      expect(span.setAttributes).toHaveBeenCalledWith({
        'deadline_window.outcome': 'valid',
      });
      expect(write).not.toHaveBeenCalled();
    });

    it.each(['too_early', 'too_late'] as const)(
      'logs a %s deadline once as a warning, without the day',
      (verdict) => {
        reportDeadlineVerdict(verdict);

        expect(events()).toEqual([
          {
            severity: 'WARNING',
            message: 'Deadline outside the deadline buffer window',
            event: 'deadline_window.validation.completed',
            component: 'deadline_buffer',
            operation: 'validate',
            outcome: verdict,
            environment: 'staging',
          },
        ]);
        expect(span.setAttributes).toHaveBeenCalledWith({
          'deadline_window.outcome': verdict,
        });
      },
    );

    it('reports nothing to a span when none is active', () => {
      vi.mocked(getActiveSpan).mockReturnValueOnce(undefined);

      expect(() => reportDeadlineVerdict('too_late')).not.toThrow();
    });
  });
});
