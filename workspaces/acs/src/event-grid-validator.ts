import { logger } from '@leyyo/core';
import { HttpClient } from '@leyyo/http';
import { FQN } from './leyyo/namespace.ts';

const log = logger.named(FQN.of('EventGridValidator'));

/** How long one `GET` of a `validationUrl` may take. */
const VALIDATION_TIMEOUT_MS = 10_000;

/**
 * Completes the manual validation handshake of an Event Grid subscription: a `GET` to the
 * `validationUrl` of its validation event, after the endpoint answered that event. The caller
 * has checked the address; this class calls what it is given.
 * @see https://learn.microsoft.com/azure/event-grid/end-point-validation-event-grid-events-schema
 */
export class EventGridValidator {
  /** `connection` is the name of the SMS connection, for the log lines. */
  constructor(private readonly _connection: string) {}

  /**
   * Plans the `GET`s of `url`: the first after `delaysMs[0]`, each next one only after a failed
   * one, its delay counted from that failure. The timers never keep the process up.
   */
  plan(url: URL, delaysMs: readonly number[]): void {
    this._plan(url, delaysMs, 0);
  }

  /** Runs attempt `index` after its delay. */
  private _plan(url: URL, delaysMs: readonly number[], index: number): void {
    const delayMs = delaysMs[index];
    if (delayMs === undefined) {
      return;
    }
    setTimeout(() => {
      void this._validate(url, delaysMs, index);
    }, delayMs).unref();
  }

  /**
   * One `GET` of the address; a failed one plans the next, the last one is logged as an error.
   * The address carries the token of the subscription, so only its host is logged.
   */
  private async _validate(url: URL, delaysMs: readonly number[], index: number): Promise<void> {
    const fields = { connection: this._connection, host: url.host, attempt: index + 1 };
    try {
      const query: Record<string, string[]> = {};
      for (const [key, value] of url.searchParams) {
        (query[key] ??= []).push(value);
      }
      await new HttpClient({
        name: 'acs-event-grid',
        baseUrl: url.origin,
        // A third party: no correlation id, no baggage.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
      }).get(url.pathname, {
        query,
        retry: false,
        // Its own limit: the call that brought the event has ended by now.
        signal: AbortSignal.timeout(VALIDATION_TIMEOUT_MS),
      });
      log.info('the Event Grid subscription of the delivery reports was validated', fields);
    } catch (e) {
      if (index + 1 >= delaysMs.length) {
        log.error('the validationUrl of Event Grid could not be called', e, fields);
      } else {
        log.warn('the validationUrl of Event Grid could not be called; trying again', e, fields);
      }
      this._plan(url, delaysMs, index + 1);
    }
  }
}
