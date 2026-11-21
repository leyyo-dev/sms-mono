import { metricFactory, testResets, type MetricCounter, type MetricHistogram } from '@leyyo/core';

/**
 * How a send ended: `ok` (every recipient accepted), `partial` (some refused), or the error class
 * it failed with (`invalid`, `rejected`, `invalid-number`, `quota`, `timeout`, `unavailable`,
 * `authentication`, `error` for any other).
 */
export type SmsOutcome =
  | 'ok'
  | 'partial'
  | 'invalid'
  | 'rejected'
  | 'invalid-number'
  | 'quota'
  | 'timeout'
  | 'unavailable'
  | 'authentication'
  | 'error';

/**
 * The Prometheus metrics of the SMS connections, created through `metricFactory` of
 * `@leyyo/core` at their first use: `sms_sent_total` (the sends, by connection and outcome),
 * `sms_send_duration_seconds` (how long they took) and `sms_segments_total` (the parts the
 * accepted recipients take, the provider's count or the base's). Nothing is measured until the
 * application plugs a metrics package into the core. Never labelled by a number, a text or a tag.
 */
export interface SmsMetrics {
  /** Counts a send by how it ended and records how long it took. */
  measured(connection: string, outcome: SmsOutcome, seconds: number): void;
  /** Adds the parts of the accepted recipients of a send. */
  counted(connection: string, segments: number): void;
  /** Only for tests: forgets the metrics; they are created again at their first use. */
  $testReset(): void;
}

/** The metrics, once created. */
interface SmsMetricSet {
  readonly sent: MetricCounter;
  readonly duration: MetricHistogram;
  readonly segments: MetricCounter;
}

class SmsMetricsImpl implements SmsMetrics {
  private _metrics: SmsMetricSet | undefined;

  measured(connection: string, outcome: SmsOutcome, seconds: number): void {
    const metrics = this._create();
    metrics.sent.inc({ connection, outcome });
    metrics.duration.observe({ connection, outcome }, seconds);
  }

  counted(connection: string, segments: number): void {
    if (segments > 0) {
      this._create().segments.inc({ connection }, segments);
    }
  }

  $testReset(): void {
    this._metrics = undefined;
  }

  /** Creates the metrics in `metricFactory` once. */
  private _create(): SmsMetricSet {
    this._metrics ??= {
      sent: metricFactory.createCounter({
        name: 'sms_sent_total',
        help: 'Messages an SMS connection was asked to send, by how the send ended',
        labelNames: ['connection', 'outcome'],
      }),
      duration: metricFactory.createHistogram({
        name: 'sms_send_duration_seconds',
        help: 'How long a send of an SMS connection took',
        labelNames: ['connection', 'outcome'],
      }),
      segments: metricFactory.createCounter({
        name: 'sms_segments_total',
        help: 'The parts the accepted recipients of an SMS connection take, as the provider bills them',
        labelNames: ['connection'],
      }),
    };
    return this._metrics;
  }
}

/** The metrics of the SMS connections of the process. */
export const smsMetrics: SmsMetrics = new SmsMetricsImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.sms.metrics', () => {
  smsMetrics.$testReset();
});
