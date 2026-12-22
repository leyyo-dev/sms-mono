import { metricFactory, testResets, type MetricCounter, type MetricHistogram } from '@leyyo/core';

/** The operation of a verification connection that is measured. */
export type SmsVerifyOp = 'send' | 'check';

/**
 * How a call ended: `ok` (a code sent; a check answered, right or wrong), or the error class it
 * failed with (`invalid`, `rejected`, `not-found`, `quota`, `timeout`, `unavailable`,
 * `authentication`, `error` for any other).
 */
export type SmsVerifyOutcome =
  | 'ok'
  | 'invalid'
  | 'rejected'
  | 'not-found'
  | 'quota'
  | 'timeout'
  | 'unavailable'
  | 'authentication'
  | 'error';

/**
 * The Prometheus metrics of the verification connections, created through `metricFactory` of
 * `@leyyo/core` at their first use: `smsverify_calls_total` (the calls, by connection, operation
 * and outcome), `smsverify_call_duration_seconds` (how long they took) and
 * `smsverify_checks_total` (the answered checks, by connection and the status they found). Never
 * labelled by a number, a code or an id.
 */
export interface SmsVerifyMetrics {
  /** Counts a call by how it ended and records how long it took. */
  measured(connection: string, op: SmsVerifyOp, outcome: SmsVerifyOutcome, seconds: number): void;
  /** Counts an answered check by the status it found (`approved`, `pending`, ...). */
  checked(connection: string, status: string): void;
  /** Only for tests: forgets the metrics; they are created again at their first use. */
  $testReset(): void;
}

/** The metrics, once created. */
interface SmsVerifyMetricSet {
  readonly calls: MetricCounter;
  readonly duration: MetricHistogram;
  readonly checks: MetricCounter;
}

class SmsVerifyMetricsImpl implements SmsVerifyMetrics {
  private _metrics: SmsVerifyMetricSet | undefined;

  measured(connection: string, op: SmsVerifyOp, outcome: SmsVerifyOutcome, seconds: number): void {
    const metrics = this._create();
    metrics.calls.inc({ connection, op, outcome });
    metrics.duration.observe({ connection, op, outcome }, seconds);
  }

  checked(connection: string, status: string): void {
    this._create().checks.inc({ connection, status });
  }

  $testReset(): void {
    this._metrics = undefined;
  }

  /** Creates the metrics in `metricFactory` once. */
  private _create(): SmsVerifyMetricSet {
    this._metrics ??= {
      calls: metricFactory.createCounter({
        name: 'smsverify_calls_total',
        help: 'Calls of a verification connection (codes sent, codes checked), by how they ended',
        labelNames: ['connection', 'op', 'outcome'],
      }),
      duration: metricFactory.createHistogram({
        name: 'smsverify_call_duration_seconds',
        help: 'How long a call of a verification connection took',
        labelNames: ['connection', 'op', 'outcome'],
      }),
      checks: metricFactory.createCounter({
        name: 'smsverify_checks_total',
        help: 'Answered checks of a verification connection, by the status they found',
        labelNames: ['connection', 'status'],
      }),
    };
    return this._metrics;
  }
}

/** The metrics of the verification connections of the process. */
export const smsVerifyMetrics: SmsVerifyMetrics = new SmsVerifyMetricsImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.sms.verify-metrics', () => {
  smsVerifyMetrics.$testReset();
});
