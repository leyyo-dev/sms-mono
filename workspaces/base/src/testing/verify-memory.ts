import { randomInt } from 'node:crypto';
import type { HookSet } from '@leyyo/core';
import {
  SmsVerifyBase,
  SmsVerifyNotFoundError,
  SmsVerifySetup,
  type SmsVerifyChannel,
  type SmsVerifyCheck,
  type SmsVerifyErrorClass,
  type SmsVerifyHook,
  type SmsVerifyOptions,
  type SmsVerifySettings,
  type SmsVerifyStarted,
  type SmsVerifyStatus,
  type WireVerify,
} from '@leyyo/sms/verify';

/** The options of a memory verification connection. */
export interface SmsVerifyMemoryOptions extends SmsVerifyOptions {
  /** The digits of a code: 6 when missing (4 to 10). */
  readonly codeLength?: number | undefined;
  /** How long a code may be checked, in milliseconds: 10 minutes when missing. */
  readonly ttlMs?: number | undefined;
  /** How many wrong codes a verification takes before it fails: 5 when missing. */
  readonly maxAttempts?: number | undefined;
  /** The channels it offers: every one when missing. */
  readonly channels?: readonly SmsVerifyChannel[] | undefined;
}

/** A verification `SmsVerifyMemory` keeps, with the code a provider would never show. */
export interface SmsVerifyMemoryEntry extends WireVerify {
  /** The id it answered: `memory-1`, `memory-2`, ... */
  readonly verificationId: string;
  /** The code "sent" to the owner. */
  readonly code: string;
  /** When it runs out, epoch milliseconds. */
  readonly expiresAt: number;
  /** The wrong codes given so far. */
  attempts: number;
  /** Where it stands. */
  status: SmsVerifyStatus;
}

/** The setup of `SmsVerifyMemory`: `.configure({ ... })` with options only, `.attach()`. */
export class SmsVerifyMemorySetup extends SmsVerifySetup<SmsVerifyMemory, SmsVerifyMemoryOptions> {}

/**
 * A verification connection that sends nothing, for tests of code that verifies numbers:
 * `SmsVerifyMemory.configure({}).attach()`. It makes a code for every `sendCode`, keeps it in
 * `sent` (a test reads it with `codeOf(verificationId)`, as the user would read the message) and
 * checks it as a provider does: a wrong code leaves the verification `pending` until
 * `maxAttempts` wrong ones make it `failed`; after `ttlMs` it is `expired`; once approved, expired
 * or failed it is forgotten at its next check (`SmsVerifyNotFoundError`), like Twilio Verify.
 * `failNext(e)` makes the next call fail, `failOpen(e)` every open, `$testDrop(e)` the calls of
 * the open connection. It has no config: `.configure(...)` takes only options.
 */
export class SmsVerifyMemory extends SmsVerifyBase<SmsVerifyMemoryEntry[], SmsVerifyMemoryOptions> {
  /** Opens at start unless `eager: false` (or `SMS_VERIFY_EAGER`) says otherwise. */
  static override defaultEager = true;

  private readonly _sent: SmsVerifyMemoryEntry[] = [];
  private readonly _ended = new Set<string>();
  private _count = 0;
  private _next: Error | undefined;
  private _openError: Error | undefined;
  private _dropError: Error | undefined;
  /** The clock, for tests of the expiry. */
  private _now: () => number = Date.now;

  /** The setup of a memory connection; `main` without a name. */
  static create(name?: string): SmsVerifyMemorySetup {
    return new SmsVerifyMemorySetup(
      name,
      (settings, n, _library, hooks) => new SmsVerifyMemory(n, settings, hooks),
      undefined,
    );
  }

  /** @internal */
  protected constructor(
    name: string,
    settings: SmsVerifySettings<SmsVerifyMemoryOptions, SmsVerifyMemoryOptions>,
    hooks: HookSet<SmsVerifyHook> | undefined,
  ) {
    super('memory', name, settings, undefined, hooks);
  }

  /**
   *
   */
  override get channels(): readonly SmsVerifyChannel[] {
    return this.resolved().channels ?? ['sms', 'voice', 'email'];
  }

  /** The verifications started so far, oldest first; kept after `close`. */
  get sent(): readonly SmsVerifyMemoryEntry[] {
    return this._sent;
  }

  /** The last verification started; `undefined` before the first. */
  get last(): SmsVerifyMemoryEntry | undefined {
    return this._sent.at(-1);
  }

  /** The code of a verification, as its owner would read it; `undefined` for an unknown id. */
  codeOf(verificationId: string): string | undefined {
    return this._sent.find((v) => v.verificationId === verificationId)?.code;
  }

  /** Forgets the verifications started so far; the ids go on counting. */
  clear(): void {
    this._sent.length = 0;
    this._ended.clear();
  }

  /** Makes the next `sendCode` or `checkCode` fail with `error`, after the request was checked. */
  failNext(error: Error): void {
    this._next = error;
  }

  /** Makes every open fail with `error`; `undefined` lets it open again. */
  failOpen(error: Error | undefined): void {
    this._openError = error;
  }

  /**
   * Only for tests: makes the pings and calls of the open connection fail with `error`;
   * `undefined` lets it answer again. The connection stays open.
   */
  $testDrop(error: Error | undefined): void {
    this._dropError = error;
  }

  /** Only for tests: the clock the expiry is read from; `undefined` for the real one. */
  $testClock(now: (() => number) | undefined): void {
    this._now = now ?? Date.now;
  }

  protected open(): Promise<SmsVerifyMemoryEntry[]> {
    return this._openError === undefined
      ? Promise.resolve(this._sent)
      : Promise.reject(this._openError);
  }

  protected disconnect(): Promise<void> {
    return Promise.resolve();
  }

  protected override pingServer(
    native: SmsVerifyMemoryEntry[],
    signal: AbortSignal,
  ): Promise<void> {
    return this._dropError === undefined
      ? super.pingServer(native, signal)
      : Promise.reject(this._dropError);
  }

  protected start(native: SmsVerifyMemoryEntry[], wire: WireVerify): Promise<SmsVerifyStarted> {
    const failure = this._failure();
    if (failure !== undefined) {
      return Promise.reject(failure);
    }
    const { codeLength = 6, ttlMs = 600_000 } = this.resolved();
    this._count++;
    const verificationId = `memory-${String(this._count)}`;
    const code = Array.from({ length: codeLength }, () => String(randomInt(10))).join('');
    native.push({
      ...wire,
      verificationId,
      code,
      expiresAt: this._now() + ttlMs,
      attempts: 0,
      status: 'pending',
    });
    return Promise.resolve({ verificationId });
  }

  protected check(native: SmsVerifyMemoryEntry[], check: SmsVerifyCheck): Promise<SmsVerifyStatus> {
    const failure = this._failure();
    if (failure !== undefined) {
      return Promise.reject(failure);
    }
    const entry = native.find((v) => v.verificationId === check.verificationId);
    if (entry === undefined || this._ended.has(entry.verificationId)) {
      return Promise.reject(
        new SmsVerifyNotFoundError({ connection: this.name, driver: this.tech, op: 'check' }),
      );
    }
    if (this._now() >= entry.expiresAt) {
      entry.status = 'expired';
    } else if (entry.code === check.code) {
      entry.status = 'approved';
    } else {
      entry.attempts++;
      if (entry.attempts >= (this.resolved().maxAttempts ?? 5)) {
        entry.status = 'failed';
      }
    }
    if (entry.status !== 'pending') {
      this._ended.add(entry.verificationId);
    }
    return Promise.resolve(entry.status);
  }

  protected errorClassOf(): SmsVerifyErrorClass | undefined {
    return undefined;
  }

  /** The failure of the next call: a drop, or the error of `failNext` (once). */
  private _failure(): Error | undefined {
    if (this._dropError !== undefined) {
      return this._dropError;
    }
    const next = this._next;
    this._next = undefined;
    return next;
  }
}
