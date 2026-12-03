import * as Sentry from '@sentry/nestjs';
import { monitored } from './security-events.js';

/**
 * Operational telemetry for one component's own functions: a Sentry span per call, labelled with
 * how it ended, and a one-line JSON event on stdout that Cloud Run hands to Cloud Logging, where a
 * log-based metric counts it. Every field is a fixed, low-cardinality label: no id, email, date,
 * value or error message ever goes in (OWASP A09:2025). Telemetry fails safe: nothing here can
 * change a result or replace the error a caller sees.
 */

export type Severity = 'INFO' | 'WARNING' | 'ERROR';

export interface OperationEvent {
  severity: Severity;
  message: string;
  event: string;
  component: string;
  operation: string;
  outcome: string;
  durationMs?: number;
  errorType?: string;
}

export type SpanAttributes = Record<string, string>;

/** How a traced call reports its ending; each callback runs once, after the work settles. */
export interface Settle<T> {
  outcome?: (result: T) => string;
  completed?: (outcome: string, durationMs: number) => void;
  failed?: (errorType: string, durationMs: number) => void;
}

// The label instrument.ts gives Sentry, so a log line and a span name the same environment.
function environment(): string {
  return (
    process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development'
  );
}

function safely(work: () => void): void {
  try {
    work();
  } catch {
    // Telemetry never decides an operation's fate.
  }
}

/** One JSON line on stdout. Cloud Logging reads `severity` and `message` from it. */
export function logEvent(entry: OperationEvent): void {
  safely(() => {
    process.stdout.write(
      `${JSON.stringify({ ...entry, environment: environment() })}\n`,
    );
  });
}

const CLASS_NAME = /^[A-Za-z_$][\w$]{0,63}$/;

/** The error's class only: a message can quote an email or a stored value. */
export function errorType(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  return CLASS_NAME.test(name) ? name : 'unknown';
}

/** Adds attributes to the span the call runs in, if there is one. */
export function markSpan(attributes: SpanAttributes): void {
  safely(() => Sentry.getActiveSpan()?.setAttributes(attributes));
}

function elapsedSince(started: number): number {
  return Math.round((performance.now() - started) * 10) / 10;
}

/**
 * Runs `work` in a span (monitored), then labels the span `monitoring.outcome` and calls the
 * matching settle callback. The outcome is only known once `work` has resolved, so for a
 * transaction it is set after the commit, never before.
 */
export function traced<T>(
  name: string,
  attributes: SpanAttributes,
  work: () => Promise<T>,
  settle: Settle<T> = {},
): Promise<T> {
  return monitored(name, attributes, async () => {
    const started = performance.now();
    let result: T;
    try {
      result = await work();
    } catch (error) {
      const type = errorType(error);
      markSpan({ 'monitoring.outcome': 'error', 'monitoring.error_type': type });
      safely(() => settle.failed?.(type, elapsedSince(started)));
      throw error;
    }
    safely(() => {
      const outcome = settle.outcome?.(result) ?? 'success';
      markSpan({ 'monitoring.outcome': outcome });
      settle.completed?.(outcome, elapsedSince(started));
    });
    return result;
  });
}
