import { captureMessage, startSpan } from '@sentry/nestjs';
import {
  monitored,
  reportConfigurationChange,
  reportDeliveryFailure,
  reportSecurityEvent,
} from './security-events.js';

// Mock the SDK: the test checks what we hand Sentry, not that an event leaves the machine.
vi.mock('@sentry/nestjs', () => ({
  captureMessage: vi.fn(),
  startSpan: vi.fn((_options: unknown, work: () => unknown) => work()),
}));

describe('security events in Sentry', () => {
  afterEach(() => vi.clearAllMocks());

  // An alert rule matches the security_event tag, so the event name is the contract, and the
  // only person data is the internal user id: no email, no code (OWASP A09:2025).
  it('reports a security event as a tagged warning that names only the user id', () => {
    reportSecurityEvent('admin_confirmation.locked_out', { userId: 'user-1' });

    expect(captureMessage).toHaveBeenCalledExactlyOnceWith(
      'admin_confirmation.locked_out',
      {
        level: 'warning',
        tags: {
          security_event: 'admin_confirmation.locked_out',
          component: 'admin_confirmation',
        },
        user: { id: 'user-1' },
      },
    );
  });

  // A setting that moves every creator's deadlines is worth telling the team about at once. The
  // alert rule matches the config_change tag; the values stay in Log Aktivitas (OWASP A09:2025).
  it('reports a configuration change as a tagged info event that names only the user id', () => {
    reportConfigurationChange('deadline_buffer.changed', { userId: 'user-1' });

    expect(captureMessage).toHaveBeenCalledExactlyOnceWith(
      'deadline_buffer.changed',
      {
        level: 'info',
        tags: {
          config_change: 'deadline_buffer.changed',
          component: 'deadline_buffer',
        },
        user: { id: 'user-1' },
      },
    );
  });

  it('reports a change made with no signed-in user without a user', () => {
    reportConfigurationChange('deadline_buffer.changed', {
      userId: undefined,
    });

    expect(captureMessage).toHaveBeenCalledExactlyOnceWith(
      'deadline_buffer.changed',
      expect.not.objectContaining({ user: expect.anything() }),
    );
  });

  // A mail server's error can quote the recipient, so only the error's class name is kept.
  it('reports an email that never left as an error, keeping the cause class but not its message', () => {
    reportDeliveryFailure(
      'admin_confirmation',
      new TypeError('550 rejected gunta@tofly.id'),
    );

    expect(captureMessage).toHaveBeenCalledExactlyOnceWith(
      'admin_confirmation.email_not_sent',
      {
        level: 'error',
        tags: { component: 'admin_confirmation', failure: 'email_not_sent' },
        extra: { cause: 'TypeError' },
      },
    );
    expect(JSON.stringify(vi.mocked(captureMessage).mock.calls)).not.toContain(
      'gunta@tofly.id',
    );
  });

  it('names a thrown value that is not an Error as unknown', () => {
    reportDeliveryFailure('admin_confirmation', 'connection reset');

    expect(captureMessage).toHaveBeenCalledWith(
      'admin_confirmation.email_not_sent',
      expect.objectContaining({ extra: { cause: 'unknown' } }),
    );
  });

  it('times a call as one span with the attributes given and returns its result', async () => {
    const result = await monitored(
      'review-queue.list',
      { 'queue.tab': 'resubmit' },
      async () => 42,
    );

    expect(result).toBe(42);
    expect(startSpan).toHaveBeenCalledExactlyOnceWith(
      {
        name: 'review-queue.list',
        op: 'function',
        attributes: { 'queue.tab': 'resubmit' },
      },
      expect.any(Function),
    );
  });
});
