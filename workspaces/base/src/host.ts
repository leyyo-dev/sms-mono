import {
  closing,
  connections,
  healthChecks,
  Injectable,
  type Connection,
  OnBootstrap,
  OnShutdown,
} from '@leyyo/core';
import { SmsUnavailableError } from './sms-unavailable.error.ts';
import { smses } from './pool.ts';

/**
 * Puts the SMS connections into the lifecycle: they open at bootstrap and close at shutdown.
 * Every connection gets a non-critical health check, `sms-<name>`, in `healthChecks` of
 * `@leyyo/core`, and `smsMetrics` measures the sends through `metricFactory`; both report
 * once the application plugs in its infra package. Joins the application when the package is
 * imported; never call it yourself.
 */
@Injectable()
export class SmsHost {
  /**
   * Attaches the setups left without `.attach()`, then opens every connection; a required one that
   * fails stops the start, an optional one (`.optional()`) is tried again in the background.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    smses.$leyyo.verify();
    await Promise.all(
      smses.list().map((d) =>
        connections.open({
          area: 'sms',
          name: d.name,
          open: () => d.connect(),
          probe: () => connections.probe(d),
          unavailable: () => new SmsUnavailableError({ connection: d.name, op: 'down' }),
        }),
      ),
    );
    this._registerChecks();
  }

  /**
   * Closes every connection; one that fails to close is logged as a warning and does not keep the
   * others open.
   */
  @OnShutdown()
  async close(): Promise<void> {
    connections.stop('sms');
    await Promise.all(
      smses
        .list()
        .map((d) => closing.quietly(() => d.close(), { area: 'sms', connection: d.name })),
    );
  }

  /** A check per connection in `healthChecks` of `@leyyo/core`, once per process. */
  private _registerChecks(): void {
    for (const connection of smses.list()) {
      const name = `sms-${connection.name}`;
      if (!healthChecks.has(name)) {
        healthChecks.register({
          name,
          critical: false,
          ...this._connectionOf(connection.name),
          check: (signal) => this._ping(() => connection.ping(), signal),
        });
      }
    }
  }

  /**
   * The ping of a health check, given up at once with the signal's reason when the health package
   * aborts the signal (the check ran out of time), instead of waiting for the server.
   */
  private async _ping(ping: () => Promise<unknown>, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    let abort = (): void => undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      abort = () => {
        reject(signal.reason as Error);
      };
      signal.addEventListener('abort', abort, { once: true });
    });
    try {
      await Promise.race([ping(), aborted]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  /** The state of a connection for its health check, once it was opened. */
  private _connectionOf(name: string): { connection?: Connection } {
    const connection = connections.find('sms', name);
    return connection === undefined ? {} : { connection };
  }
}
