import {
  closing,
  connections,
  healthChecks,
  Injectable,
  type Connection,
  type ConnectionSpec,
  logger,
  OnBootstrap,
  OnReady,
  OnShutdown,
  OnVerify,
  type HookCall,
} from '@leyyo/core';
import { SmsVerifyUnavailableError } from './sms-verify-unavailable.error.ts';
import type { SmsVerifyBase } from './verify-base.ts';
import { smsVerifies } from './verify-pool.ts';
import { FQN } from '../leyyo/namespace.ts';

const log = logger.named(FQN.of('SmsVerifyHost'));
/** The watch of the pool (`@leyyo/core`): tells of a late attach and keeps the work it began. */
const watch = smsVerifies.$leyyo.watch;

/**
 * Puts the verification connections into the lifecycle: an eager one opens at bootstrap, any other on its
 * first call; all close at shutdown.
 * Every connection gets a non-critical health check, `smsverify-<name>`, in `healthChecks` of
 * `@leyyo/core`, and `smsVerifyMetrics` measures the calls through `metricFactory`; both report
 * once the application plugs in its infra package. A connection attached after `connect` ran
 * (inside a bootstrap hook that runs after it, or while the application runs) joins the same way
 * as it is attached. Joins the application when the package is imported; never call it yourself.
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
    // From here on a connection joins as it is attached (record-39).
    watch.begin();
    watch.watch(this._startLate);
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
   * Waits for the connections attached after `connect` (inside a bootstrap or a ready hook): the
   * config of each was read as it was attached, and an eager one opens then. A wrong config or an
   * eager required connection that cannot open stops the start here, as in `connect`. Runs at
   * `ready` and again at `verify`, after every ready hook; one attached later still opens on its
   * first call (an eager one at once, its failure logged as an error).
   * @throws {ConfigLoadError} and the errors of an eager connection's open.
   */
  @OnReady()
  @OnVerify()
  async connectLate(call?: HookCall): Promise<void> {
    // The start ends at `verify` (and on a direct call): a late one logs its failure from then on.
    await watch.settle(call?.stage !== 'ready');
  }

  /**
   * Brings a connection attached after `connect` into the lifecycle: known to `connections` at
   * once, so its first call opens it; its config read and an eager one opened in the
   * background, waited for by `connectLate` during the start and logged as an error after it. A
   * field, so the same function is watched once however often `connect` runs.
   */
  private readonly _startLate = (connection: SmsVerifyBase): void => {
    connections.register(this._specOf(connection, false));
    this._registerChecks([connection]);
    const starting = Promise.resolve().then(() => {
      connection.$leyyo.check();
      return connections.start(this._specOf(connection));
    });
    watch.late(starting, (e) => {
      log.error('an SMS verification connection attached after the start failed', e, {
        connection: connection.name,
        driver: connection.tech,
      });
    });
  };

  /**
   * Closes every connection; one that fails to close is logged as a warning and does not keep the
   * others open.
   */
  @OnShutdown()
  async close(): Promise<void> {
    watch.unwatch();
    connections.stop('smsverify');
    // A close builds nothing: a setup left without .attach() was never started.
    await Promise.all(
      smsVerifies.$leyyo
        .attached()
        .map((d) => closing.quietly(() => d.close(), { area: 'smsverify', connection: d.name })),
    );
  }

  /** How `connections` opens a connection, and when (its direction, whether it is eager). */
  private _specOf(
    connection: SmsVerifyBase,
    isEager = connection.$leyyo.isEager(),
  ): ConnectionSpec {
    return {
      area: 'smsverify',
      name: connection.name,
      open: (signal?: AbortSignal) => connection.connect(signal),
      probe: () => connections.probe(connection),
      unavailable: () =>
        new SmsVerifyUnavailableError({
          connection: connection.name,
          driver: connection.tech,
          op: 'down',
        }),
      direction: connection.direction,
      isEager,
    };
  }

  /** A check per connection in `healthChecks` of `@leyyo/core`, once per process. */
  private _registerChecks(list: readonly SmsVerifyBase[] = smsVerifies.list()): void {
    for (const connection of list) {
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
