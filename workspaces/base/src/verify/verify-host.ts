import {
  closing,
  connections,
  healthChecks,
  Injectable,
  type Connection,
  type ConnectionSpec,
  OnBootstrap,
  OnShutdown,
} from '@leyyo/core';
import { SmsVerifyUnavailableError } from './sms-verify-unavailable.error.ts';
import type { SmsVerifyBase } from './verify-base.ts';
import { smsVerifies } from './verify-pool.ts';

/**
 * Puts the verification connections into the lifecycle: an eager one opens at bootstrap, any other on its
 * first call; all close at shutdown.
 * Every connection gets a non-critical health check, `smsverify-<name>`, in `healthChecks` of
 * `@leyyo/core`, and `smsVerifyMetrics` measures the calls through `metricFactory`; both report
 * once the application plugs in its infra package. Joins the application when the package is
 * imported; never call it yourself.
 */
@Injectable()
export class SmsVerifyHost {
  /**
   * Attaches the setups left without `.attach()`, reads the config of every connection (a wrong
   * config stops the start, opened or not), then opens the eager ones
   * (`.configure({ eager: true })`, `SMS_VERIFY_<DRIVER>_EAGER`, `SMS_VERIFY_EAGER`). Any other opens on its first
   * call (its driver makes its client then), and its health check is `UP` (idle) until then. A
   * required connection that fails to open stops the start, an optional one (`.optional()`) is
   * tried again in the background.
   * @throws {ConfigLoadError}, and what an eager open throws.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    smsVerifies.$leyyo.verify();
    const list = smsVerifies.list();
    // Read and checked at start, also for a connection that opens later.
    list.forEach((d) => {
      d.$leyyo.check();
    });
    const specs = list.map((d) => this._specOf(d));
    specs.forEach((s) => connections.register(s));
    await connections.startAll(specs);
    this._registerChecks();
  }

  /**
   * Closes every connection; one that fails to close is logged as a warning and does not keep the
   * others open.
   */
  @OnShutdown()
  async close(): Promise<void> {
    connections.stop('smsverify');
    // A close builds nothing: a setup left without .attach() was never started.
    await Promise.all(
      smsVerifies.$leyyo
        .attached()
        .map((d) => closing.quietly(() => d.close(), { area: 'smsverify', connection: d.name })),
    );
  }

  /** How `connections` opens a connection, and when (its direction, whether it is eager). */
  private _specOf(connection: SmsVerifyBase): ConnectionSpec {
    return {
      area: 'smsverify',
      name: connection.name,
      open: () => connection.connect(),
      probe: () => connections.probe(connection),
      unavailable: () =>
        new SmsVerifyUnavailableError({
          connection: connection.name,
          driver: connection.tech,
          op: 'down',
        }),
      direction: connection.direction,
      isEager: connection.$leyyo.isEager(),
    };
  }

  /** A check per connection in `healthChecks` of `@leyyo/core`, once per process. */
  private _registerChecks(): void {
    for (const connection of smsVerifies.list()) {
      const name = `smsverify-${connection.name}`;
      if (!healthChecks.has(name)) {
        healthChecks.register({
          name,
          critical: false,
          ...this._connectionOf(connection.name),
          check: () => connection.ping(),
        });
      }
    }
  }

  /** The state of a connection for its health check (idle until its first call). */
  private _connectionOf(name: string): { connection?: Connection } {
    const connection = connections.find('smsverify', name);
    return connection === undefined ? {} : { connection };
  }
}
