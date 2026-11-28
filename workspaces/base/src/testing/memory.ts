import type { HookSet } from '@leyyo/core';
import {
  SmsBase,
  SmsSetup,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsOptions,
  type SmsSettings,
  type WireSms,
} from '@leyyo/sms';

/** The options of a memory connection: only those every driver shares (`from`, the limits). */
export type SmsMemoryOptions = SmsOptions;

/** A message `SmsMemory` was asked to send, as the driver got it, with the id it answered. */
export interface SmsMemoryMessage extends WireSms {
  /** The id it answered: `memory-1`, `memory-2`, ... */
  readonly messageId: string;
  /** The recipients it took: every one but those of `refuseNumbers`. */
  readonly accepted: readonly string[];
}

/** The setup of `SmsMemory`: `.configure({ ... })` with options only, `.attach()`. */
export class SmsMemorySetup extends SmsSetup<SmsMemory, SmsMemoryOptions> {}

/**
 * An SMS connection that sends nothing, for tests of code that sends SMS:
 * `SmsMemory.create().configure({ from: 'Velo' }).attach()`. It keeps every message it was asked
 * to send in `sent`, as drivers get it (checked, every number in E.164, the text counted), answers
 * `memory-<n>` as the id (`memory-<n>.<i>` for the recipient at `i`) and every recipient as
 * accepted, with the parts of the base's count, but the numbers of `refuseNumbers`.
 * `failNext(e)` makes the next send fail, `failOpen(e)` every open until it is cleared,
 * `$testDrop(e)` (only for tests) the pings and sends of the open connection. It has no config:
 * `.configure(...)` takes only options (`leyyo.core.config.no-config` otherwise).
 */
export class SmsMemory extends SmsBase<SmsMemoryMessage[]> {
  /** Opens at start unless `eager: false` (or the area's `_EAGER` key) says otherwise. */
  static override defaultEager = true;

  private readonly _sent: SmsMemoryMessage[] = [];
  private readonly _refused = new Set<string>();
  private _count = 0;
  private _next: Error | undefined;
  private _openError: Error | undefined;
  private _dropError: Error | undefined;

  /** The setup of a memory connection; `main` without a name. */
  static create(name?: string): SmsMemorySetup {
    return new SmsMemorySetup(
      name,
      (settings, n, _library, hooks) => new SmsMemory(n, settings, hooks),
      undefined,
    );
  }

  /** @internal */
  protected constructor(
    name: string,
    settings: SmsSettings<SmsMemoryOptions, SmsMemoryOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('memory', name, settings, undefined, hooks);
  }

  /** The messages sent so far, oldest first; kept after `close`. */
  get sent(): readonly SmsMemoryMessage[] {
    return this._sent;
  }

  /** The last message sent; `undefined` before the first. */
  get last(): SmsMemoryMessage | undefined {
    return this._sent.at(-1);
  }

  /** Forgets the messages sent so far; the ids go on counting. */
  clear(): void {
    this._sent.length = 0;
  }

  /**
   * Refuses these numbers (E.164) from now on, as a provider refuses a number it cannot reach:
   * their results are not accepted, with the reason `refused`; a send to none but them fails with
   * `SmsRejectedError`. An empty list accepts every number again.
   */
  refuseNumbers(numbers: readonly string[]): void {
    this._refused.clear();
    for (const n of numbers) {
      this._refused.add(n);
    }
  }

  /**
   * Makes the next send fail with `error`, after the message was checked; an error of the
   * package's classes comes out as it is, any other as `SmsProviderError` with it as the cause.
   * The message is not kept.
   */
  failNext(error: Error): void {
    this._next = error;
  }

  /**
   * Makes every open fail with `error`, as a provider that cannot be reached would
   * (`SmsUnavailableError`); `undefined` lets it open again.
   */
  failOpen(error: Error | undefined): void {
    this._openError = error;
  }

  /**
   * Only for tests: makes the pings and sends of the open connection fail with `error`, as a
   * provider cut off after it opened would (`SmsUnavailableError`); `undefined` lets it answer again.
   * The connection stays open.
   */
  $testDrop(error: Error | undefined): void {
    this._dropError = error;
  }

  protected open(): Promise<SmsMemoryMessage[]> {
    return this._openError === undefined
      ? Promise.resolve(this._sent)
      : Promise.reject(this._openError);
  }

  protected disconnect(): Promise<void> {
    return Promise.resolve();
  }

  protected override pingServer(native: SmsMemoryMessage[], signal: AbortSignal): Promise<void> {
    return this._dropError === undefined
      ? super.pingServer(native, signal)
      : Promise.reject(this._dropError);
  }

  protected deliver(native: SmsMemoryMessage[], wire: WireSms): Promise<SmsDelivery> {
    if (this._dropError !== undefined) {
      return Promise.reject(this._dropError);
    }
    const next = this._next;
    if (next !== undefined) {
      this._next = undefined;
      return Promise.reject(next);
    }
    this._count++;
    const messageId = `memory-${String(this._count)}`;
    const accepted = wire.to.filter((n) => !this._refused.has(n));
    if (accepted.length > 0) {
      native.push({ ...wire, messageId, accepted });
    }
    return Promise.resolve({
      batchId: messageId,
      results: wire.to.map((to, i) =>
        this._refused.has(to)
          ? { to, isAccepted: false, reason: 'refused' }
          : { to, isAccepted: true, messageId: `${messageId}.${String(i)}` },
      ),
    });
  }

  protected errorClassOf(): SmsErrorClass | undefined {
    return undefined;
  }
}
