import * as Sentry from '@sentry/nestjs';

/**
 * The one place that knows how our own monitoring reaches Sentry. Callers say what happened; this
 * file decides the tags an alert rule matches on and keeps person data down to an internal id.
 * An email, a code or a mail server's message never goes in (instrument.ts strips the rest).
 */

/** Moments worth an alert. The name is the contract: alert rules match the security_event tag. */
export type SecurityEvent =
  'admin_confirmation.rate_limited' | 'admin_confirmation.locked_out';

export function reportSecurityEvent(
  event: SecurityEvent,
  subject: { userId: string },
): void {
  Sentry.captureMessage(event, {
    level: 'warning',
    tags: { security_event: event, component: event.split('.')[0] },
    user: { id: subject.userId },
  });
}

/** Settings whose change the team hears about. Alert rules match the config_change tag. */
export type ConfigurationChange = 'deadline_buffer.changed';

/** A committed settings change: who changed it, by internal id. The values stay in audit_logs. */
export function reportConfigurationChange(
  change: ConfigurationChange,
  subject: { userId: string | undefined },
): void {
  Sentry.captureMessage(change, {
    level: 'info',
    tags: { config_change: change, component: change.split('.')[0] },
    ...(subject.userId === undefined ? {} : { user: { id: subject.userId } }),
  });
}

/** An email that never left. Only the error's class: an SMTP reply can quote the recipient. */
export function reportDeliveryFailure(component: string, error: unknown): void {
  Sentry.captureMessage(`${component}.email_not_sent`, {
    level: 'error',
    tags: { component, failure: 'email_not_sent' },
    extra: { cause: error instanceof Error ? error.name : 'unknown' },
  });
}

/** Times one call as a span in Sentry Performance, labelled with the attributes given. */
export function monitored<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  work: () => Promise<T>,
): Promise<T> {
  return Sentry.startSpan({ name, op: 'function', attributes }, work);
}

/** Adds attributes to the span the call runs in, if there is one. Labelling never fails a call. */
export function markSpan(attributes: Record<string, string>): void {
  try {
    Sentry.getActiveSpan()?.setAttributes(attributes);
  } catch {
    // Telemetry never decides an operation's fate.
  }
}
