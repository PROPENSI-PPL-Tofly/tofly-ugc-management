// What the Deadline Buffer (SCRUM-298) reports about itself: a span per service call and a
// Cloud Logging event for what an operator acts on. The buffer feeds every scheduling path through
// CONTENT_SCHEDULING, so a failed read blocks content create, edit and proposals for everyone.
// Who saved and the before/after values stay in audit_logs (Log Aktivitas) alone (OWASP A09:2025).

import {
  logEvent,
  type Settle,
  type SpanAttributes,
} from '../monitoring/operation-telemetry.js';
import { markSpan } from '../monitoring/security-events.js';
import type { DeadlineVerdict } from './deadline-window.js';

const COMPONENT = 'deadline_buffer';

type SpanOperation = 'read' | 'view' | 'update';

export function bufferSpan(operation: SpanOperation): SpanAttributes {
  return {
    'monitoring.component': COMPONENT,
    'monitoring.operation': operation,
  };
}

/** A successful read is a span only: reads sit on every scheduling path. */
export const readTelemetry: Settle<unknown> = {
  failed: (errorType, durationMs) =>
    logEvent({
      severity: 'ERROR',
      message: 'Deadline buffer could not be read',
      event: 'deadline_buffer.operation.failed',
      component: COMPONENT,
      operation: 'read',
      outcome: 'error',
      durationMs,
      errorType,
    }),
};

/** Every save is logged, once, after its transaction settles. */
export const updateTelemetry: Settle<{ changed: boolean }> = {
  outcome: ({ changed }) => (changed ? 'changed' : 'unchanged'),
  completed: (outcome, durationMs) =>
    logEvent({
      severity: 'INFO',
      message: 'Deadline buffer saved',
      event: 'deadline_buffer.operation.completed',
      component: COMPONENT,
      operation: 'update',
      outcome,
      durationMs,
    }),
  failed: (errorType, durationMs) =>
    logEvent({
      severity: 'ERROR',
      message: 'Deadline buffer could not be saved',
      event: 'deadline_buffer.operation.failed',
      component: COMPONENT,
      operation: 'update',
      outcome: 'error',
      durationMs,
      errorType,
    }),
};

/**
 * Where a request accepts or refuses a deadline by the buffer window: the request's span is
 * labelled either way, and only a refusal is logged (accepted ones are far too frequent). Never
 * the day, the contract or the creator.
 */
export function reportDeadlineVerdict(verdict: DeadlineVerdict): void {
  markSpan({ 'deadline_window.outcome': verdict });
  if (verdict === 'valid') {
    return;
  }
  logEvent({
    severity: 'WARNING',
    message: 'Deadline outside the deadline buffer window',
    event: 'deadline_window.validation.completed',
    component: COMPONENT,
    operation: 'validate',
    outcome: verdict,
  });
}
