import {
  BaseError,
  config,
  type ConnectionDirection,
  connections,
  DeveloperError,
  logger,
  networkErrors,
  sourceHookTool,
  sourceSettings,
  transportPolicy,
  type TransportInsecure,
  type TransportTls,
  type Connection,
  type HookSet,
  type SourceSettings,
} from '@leyyo/core';
import { wireBuilder } from '../wire-builder.ts';
import { SmsVerifyConfig } from '../config/sms-verify.config.ts';
import { SmsVerifyAuthenticationError } from './sms-verify-authentication.error.ts';
import type { SmsVerifyChannel } from './sms-verify-channel.ts';
import { SmsVerifyInvalidError } from './sms-verify-invalid.error.ts';
import { SmsVerifyNotFoundError } from './sms-verify-not-found.error.ts';
import { SmsVerifyProviderError } from './sms-verify-provider.error.ts';
import { SmsVerifyQuotaError } from './sms-verify-quota.error.ts';
import { SmsVerifyRejectedError } from './sms-verify-rejected.error.ts';
import type { SmsVerifyStatus } from './sms-verify-status.ts';
import { SmsVerifyTimeoutError } from './sms-verify-timeout.error.ts';
import { SmsVerifyUnavailableError } from './sms-verify-unavailable.error.ts';
import type {
  SmsVerifyCheck,
  SmsVerifyChecked,
  SmsVerifyRequest,
  SmsVerifySent,
  SmsVerifyStarted,
  WireVerify,
} from './verification.ts';
import { smsVerifyHooks, type SmsVerifyHook } from './verify-hooks.ts';
import { smsVerifyMetrics, type SmsVerifyOp, type SmsVerifyOutcome } from './verify-metrics.ts';
import { FQN } from '../leyyo/namespace.ts';

const log = logger.named(FQN.of('SmsVerify'));

/** One of the error classes a driver maps the errors of its library to. */
export type SmsVerifyErrorClass =
  | typeof SmsVerifyUnavailableError
  | typeof SmsVerifyAuthenticationError
  | typeof SmsVerifyQuotaError
  | typeof SmsVerifyTimeoutError
  | typeof SmsVerifyRejectedError
  | typeof SmsVerifyNotFoundError
  | typeof SmsVerifyInvalidError
  | typeof SmsVerifyProviderError;

/** The error classes of the area, with the outcome of a call that failed with each. */
const OUTCOMES: readonly (readonly [SmsVerifyErrorClass, SmsVerifyOutcome])[] = [
  [SmsVerifyInvalidError, 'invalid'],
  [SmsVerifyRejectedError, 'rejected'],
  [SmsVerifyNotFoundError, 'not-found'],
  [SmsVerifyQuotaError, 'quota'],
  [SmsVerifyTimeoutError, 'timeout'],
  [SmsVerifyUnavailableError, 'unavailable'],
  [SmsVerifyAuthenticationError, 'authentication'],
  [SmsVerifyProviderError, 'error'],
];

/** The error classes of HTTP statuses a verification API answers, for `classOfStatus`. */
const STATUSES: Readonly<Record<number, SmsVerifyErrorClass>> = {
  400: SmsVerifyRejectedError,
  401: SmsVerifyAuthenticationError,
  403: SmsVerifyAuthenticationError,
  404: SmsVerifyNotFoundError,
  408: SmsVerifyTimeoutError,
  410: SmsVerifyNotFoundError,
  422: SmsVerifyRejectedError,
  429: SmsVerifyQuotaError,
  502: SmsVerifyUnavailableError,
  503: SmsVerifyUnavailableError,
  504: SmsVerifyTimeoutError,
};

/** The name of a verification connection created without one. */
export const SMS_VERIFY_DEFAULT_NAME = 'main';

/** How long a call may take when the options give no `callTimeoutMs`: 1 minute. */
export const SMS_VERIFY_CALL_TIMEOUT_MS = 60_000;

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** An e-mail address, loosely: one `@`, no spaces or control characters, a dot in the domain. */
const EMAIL = /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u;
/** A language tag, loosely: letters and digits in parts of 1 to 8, joined by `-`. */
const LOCALE = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;
/** A code as a user types it: 3 to 12 letters and digits. */
const CODE = /^[A-Za-z0-9]{3,12}$/;
/** The longest id of a verification, and what it never holds. */
const MAX_ID = 200;
const CONTROL = /[\p{Cc}\s]/u;

/** The options every verification driver shares; a driver's options extend them. */
export interface SmsVerifyOptions {
  /**
   * How long one call (a code sent, a code checked, a ping) may take, the provider's answer
   * included: `SMS_VERIFY_CALL_TIMEOUT_MS` when missing, `0` for no limit. A call that runs out
   * of it fails with `SmsVerifyTimeoutError`; the provider may still have sent the code.
   */
  readonly callTimeoutMs?: number | undefined;
  /**
   * Whether the connection opens at start. Off by default (on for the memory driver): it opens on
   * its first call. Its config is still read and checked at start. `SMS_VERIFY_EAGER` wins over
   * it.
   */
  readonly eager?: boolean | undefined;
  /**
   * The exception of the connection from the transport policy of `@leyyo/core`
   * (`transportPolicy`): an address of the driver that leaves the machine without verified TLS is
   * refused unless the connection has `insecure: { reason }`
   * (`SMS_VERIFY_<DRIVER>_INSECURE_REASON`).
   */
  readonly insecure?: TransportInsecure | undefined;
}

/** An address a driver opens, as it reports it to the transport policy (`transportOf`). */
export interface SmsVerifyTransport {
  /** The URL or `host[:port]` the driver connects to, after its defaults. */
  readonly address: string;
  /** How it is protected; read from the scheme when missing (`https:` is `verified`). */
  readonly tls?: TransportTls | undefined;
  /** Whether it carries credentials; `true` when missing. */
  readonly hasCredentials?: boolean | undefined;
}

/**
 * Where a connection takes its settings from, given by its setup: the options themselves, or the
 * config section to read them from at bootstrap (`SourceSettings` of `@leyyo/core`).
 */
export type SmsVerifySettings<O extends object, C extends object> = SourceSettings<O, C>;

/**
 * What only the packages of leyyo use of a connection (`nam.1.6`).
 * @internal
 */
export interface SmsVerifyBaseLeyyo<O> {
  /** The options of the connection, read from its config on the first call (after the load). */
  options(): O;
  /** What `.native(...)` gave the driver; `undefined` without it. */
  readonly library: unknown;
  /** Whether the connection opens at start: `SMS_VERIFY_EAGER`, else its own `eager`. */
  isEager(): boolean;
  /**
   * Reads the options without opening: `SmsVerifyHost` calls it at start, so a wrong config stops
   * the start also for a connection that opens on its first call.
   * @throws {ConfigLoadError}
   */
  check(): void;
}

/**
 * A named connection to the verification (one-time code) API of a provider: Twilio Verify, Vonage
 * Verify, Infobip 2FA, Sinch Verification. The provider makes the code, sends it, keeps it and
 * checks it; the application never sees it. An area of its own beside `SmsBase` (the pool
 * `smsVerifies`): the channel may be a call or an e-mail, and the errors differ. `sendCode`
 * starts a verification, `checkCode` asks whether a code is right. The base checks every request
 * before the driver sees it and gives every driver the same setup, lifecycle, health check, call
 * limit, metrics and error mapping. It opens on its first call (at bootstrap when it is eager).
 */
export abstract class SmsVerifyBase<
  N = unknown,
  O extends SmsVerifyOptions = SmsVerifyOptions,
  C extends object = O,
> {
  /** The setup of the connection `main`, configured: `{Driver}.configure({ ... })`. */
  static configure<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    value: Parameters<S['configure']>[0],
  ): S {
    return this.create().configure(value);
  }

  /** The setup of a connection with a name, configured next: `{Driver}.named('login').configure({ ... })`. */
  static named<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    name: string,
  ): Pick<S, 'configure'> {
    const setup = this.create(name);
    return { configure: (value) => setup.configure(value) };
  }

  /** What the driver does with its provider: `outbound`, it only calls (`dsr.3.8`). */
  static direction: ConnectionDirection = 'outbound';

  /**
   * Whether a connection of the driver opens at start when neither its own `eager` nor
   * `SMS_VERIFY_EAGER` says: off; the memory driver says `true`.
   */
  static defaultEager = false;

  /** The name of the connection, unique among the verification connections of the process. */
  readonly name: string;
  /** The driver, e.g. `twilio`. */
  readonly tech: string;
  private readonly _verifySettings: SmsVerifySettings<O, C>;
  private readonly _verifyLibrary: unknown;
  /** The connection's own hooks, from `.hook(...)` of its setup. */
  private readonly _verifyHooks: HookSet<SmsVerifyHook> | undefined;
  private _verifyResolved: O | undefined;
  private _verifyLeyyo: SmsVerifyBaseLeyyo<O> | undefined;
  private _native: N | undefined;
  /** The connect on its way: a second `connect` joins it, `close` waits for it. */
  private _verifyConnecting: Promise<void> | undefined;
  /** When the connection opened, epoch milliseconds, for the `closed` hook. */
  private _verifyOpenedAt = 0;

  /**
   * Takes the driver, the name, where the settings come from, what `.native(...)` gave and the
   * hooks `.hook(...)` gave.
   * @throws {DeveloperError} `leyyo.smsverify.invalid-name`.
   */
  protected constructor(
    tech: string,
    name: string | undefined,
    settings: SmsVerifySettings<O, C>,
    library?: unknown,
    hooks?: HookSet<SmsVerifyHook>,
  ) {
    const given = name ?? SMS_VERIFY_DEFAULT_NAME;
    if (!NAME.test(given)) {
      throw new DeveloperError(
        'leyyo.smsverify.invalid-name',
        'A verification connection name is kebab-case',
        {
          name: given,
          hint: 'The name keys the connection in the pool, its config prefix and its metrics; it is lowercase kebab-case.',
          fix: "Give a kebab-case name: SmsVerifyTwilio.named('login').configure({ ... }), or leave it out for 'main'.",
        },
      );
    }
    this.tech = tech;
    this.name = given;
    this._verifySettings = settings;
    this._verifyLibrary = library;
    this._verifyHooks = hooks;
    if ('options' in settings) {
      this._reportTransport(settings.options);
    }
  }

  /**
   * The view of the connection for the packages of leyyo.
   * @internal
   */
  get $leyyo(): SmsVerifyBaseLeyyo<O> {
    this._verifyLeyyo ??= {
      options: () => this.resolved(),
      library: this._verifyLibrary,
      isEager: () =>
        this._areaSettings()?.eager ??
        (this.resolved().eager ?? (this.constructor as { defaultEager?: boolean }).defaultEager) ===
          true,
      check: () => {
        this.resolved();
      },
    };
    return this._verifyLeyyo;
  }

  /**
   * The channels the driver sends a code through: `sms` only by default; a driver adds what its
   * provider's API offers (`voice`, `email`). Another channel is refused before the call.
   */
  get channels(): readonly SmsVerifyChannel[] {
    return ['sms'];
  }

  /**
   * The client of the driver's library (an `HttpClient`), for what Leyyo does not offer.
   * @throws {DeveloperError} `leyyo.smsverify.not-open` before the connection opened.
   */
  get native(): N {
    if (this._native === undefined) {
      throw new DeveloperError(
        'leyyo.smsverify.not-open',
        'The native client exists once the connection is open',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The client of the library is made when the connection opens: on its first call, at bootstrap for an eager one, or by connect().',
          fix: 'Await connection.connect() before reading native, read it after a call, or open the connection at start with .configure({ eager: true }) (SMS_VERIFY_EAGER=true).',
        },
      );
    }
    return this._native;
  }

  /** What the driver does with its provider: the `static direction` of its class. */
  get direction(): ConnectionDirection {
    return (this.constructor as { direction?: ConnectionDirection }).direction ?? 'outbound';
  }

  /** Whether the connection is open. */
  get isConnected(): boolean {
    return this._native !== undefined;
  }

  /**
   * Starts a verification: the provider makes a code and sends it to `to` through the channel
   * (`sms` when missing). Answers the provider's id of the verification, which `checkCode` takes.
   * Calling it again for the same owner is the provider's business (most send the same or a new
   * code and limit how often).
   * @throws {SmsVerifyInvalidError} for a wrong request (`to`, `channel`, `locale`), before
   * anything is sent; {SmsVerifyRejectedError} when the provider refuses the owner or the
   * channel; {SmsVerifyQuotaError} for a limit; {SmsVerifyUnavailableError} when the connection
   * is down; the other error classes, mapped from the library's error.
   */
  sendCode(request: SmsVerifyRequest): Promise<SmsVerifySent> {
    return this._measure('send', async (native) => {
      const wire = this._wireOf(request);
      const client = await native();
      const started = await this._within('send', (signal) => this.start(client, wire, signal));
      if (started.verificationId === '') {
        throw new SmsVerifyProviderError({ connection: this.name, driver: this.tech, op: 'send' });
      }
      return {
        verificationId: started.verificationId,
        to: wire.to,
        channel: wire.channel,
        status: 'pending',
      };
    });
  }

  /**
   * Asks the provider whether `code` is the code of a verification. A wrong code is an answer
   * (`isApproved: false`, `pending` while it may be tried again, `expired` or `failed` when it is
   * over), never an error.
   * @throws {SmsVerifyInvalidError} for a wrong request (`verification-id`, `code`), before the
   * call; {SmsVerifyNotFoundError} when the provider knows no such verification (also one it
   * forgot once it ended); {SmsVerifyQuotaError} for too many checks; the other error classes,
   * mapped from the library's error.
   */
  checkCode(check: SmsVerifyCheck): Promise<SmsVerifyChecked> {
    return this._measure('check', async (native) => {
      const verificationId = check.verificationId.trim();
      const code = check.code.trim();
      if (verificationId === '' || verificationId.length > MAX_ID || CONTROL.test(verificationId)) {
        throw this.refuse('verification-id', 'check');
      }
      if (!CODE.test(code)) {
        throw this.refuse('code', 'check');
      }
      const client = await native();
      const status = await this._within('check', (signal) =>
        this.check(client, { verificationId, code }, signal),
      );
      smsVerifyMetrics.checked(this.name, status);
      return { verificationId, status, isApproved: status === 'approved' };
    });
  }

  /**
   * Opens the connection: `SmsVerifyHost` calls it at bootstrap for an eager one, else its first
   * call does. Does nothing when it is open; a call while one opens waits for that one.
   * @param signal aborts the open (the deadline of a shared first open, `CONNECTIONS_OPEN_TIMEOUT_MS`
   * of `@leyyo/core`): it fails at once, so the next call opens again, and a client that opens
   * anyway is closed.
   * @throws {SmsVerifyUnavailableError} and the other error classes, mapped from the library's error.
   */
  async connect(signal?: AbortSignal): Promise<void> {
    if (this._native !== undefined) {
      return;
    }
    // A missing or wrong config is the config's error, never one of the provider.
    this.resolved();
    const connecting = (this._verifyConnecting ??= this._connect(signal));
    try {
      await connecting;
    } finally {
      if (this._verifyConnecting === connecting) {
        this._verifyConnecting = undefined;
      }
    }
  }

  /**
   * Closes the connection; the lifecycle calls it at shutdown. Does nothing when it is closed.
   * @throws {SmsVerifyProviderError} and the other error classes, mapped from the library's error.
   */
  async close(): Promise<void> {
    // A connect on its way ends first, so the client it opens is closed here.
    await this._verifyConnecting?.catch(() => undefined);
    const native = this._native;
    if (native === undefined) {
      return;
    }
    this._native = undefined;
    try {
      await this.disconnect(native);
    } catch (e) {
      throw this.mapError(e, 'close');
    } finally {
      sourceHookTool.closed(smsVerifyHooks, {
        area: 'smsverify',
        tech: this.tech,
        name: this.name,
        openedAt: this._verifyOpenedAt,
        own: this._verifyHooks,
      });
    }
  }

  /**
   * The health check: the driver's cheapest call that proves the provider answers, within
   * `callTimeoutMs`; a driver without one only checks that the connection is open. A connection
   * left for its first use opens first.
   * @throws {SmsVerifyUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  async ping(): Promise<void> {
    const connection = connections.find('smsverify', this.name);
    try {
      if (connection !== undefined && !this.isConnected) {
        await connection.ensureOpen();
      }
      const native = this.getOpenNative('ping');
      await this._within('ping', (signal) => this.pingServer(native, signal));
      connection?.report();
    } catch (e) {
      throw this._reported(e, 'ping', connection);
    }
  }

  /**
   * Turns an error of the library into an error class of the area, the original as its cause. An
   * error of the area's classes and a `DeveloperError` come back as they are; another error of
   * the platform (an error of `HttpClient`) goes through the driver's `errorClassOf` first, and
   * comes back as it is when the driver does not map it.
   */
  mapError(e: unknown, op = 'native'): BaseError {
    if (e instanceof DeveloperError || OUTCOMES.some(([cls]) => e instanceof cls)) {
      return e as BaseError;
    }
    const cls = this.errorClassOf(e, op);
    if (cls !== undefined) {
      const reason = this.errorReasonOf(e);
      return cls.from(e, {
        connection: this.name,
        driver: this.tech,
        op,
        ...(reason === undefined ? {} : { reason }),
      });
    }
    return e instanceof BaseError
      ? e
      : SmsVerifyProviderError.from(e, { connection: this.name, driver: this.tech, op });
  }

  /**
   * The addresses the driver opens with `options`, after its defaults, for the transport policy
   * of `@leyyo/core`. None by default.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the default reads nothing; drivers override it
  protected transportOf(_options: O): readonly SmsVerifyTransport[] {
    return [];
  }

  /** The `insecure` option of the connection for an `HttpClient` of `@leyyo/http`. */
  protected insecureOption(): { readonly insecure?: TransportInsecure } {
    const { insecure } = this.resolved();
    return insecure?.reason === undefined ? {} : { insecure };
  }

  /**
   * The options, resolved once: those given in code, or the values of the config, read after the
   * config is loaded. Drivers read them when they open, never in their constructor.
   * @throws {ConfigLoadError}, {DeveloperError} `leyyo.core.config.wrong-config`.
   */
  protected resolved(): O {
    if (this._verifyResolved === undefined) {
      const read = sourceSettings.read(this._verifySettings, {
        area: 'smsverify',
        name: this.name,
      });
      const options = 'options' in read ? read.options : this.toOptions(read.config);
      if (!('options' in read)) {
        this._reportTransport(options);
      }
      this._verifyResolved = options;
    }
    return this._verifyResolved;
  }

  /** The options of a config: the config itself by default (`C` = `O`, `dsr.3.5`). */
  protected toOptions(values: C): O {
    return values as unknown as O;
  }

  /** Whether `code` is one of Node's codes for a server that cannot be reached. */
  protected isNetworkCode(code: unknown): boolean {
    return typeof code === 'string' && networkErrors.codes.has(code);
  }

  /**
   * The error class of an HTTP status of a verification API, for the `errorClassOf` of an HTTP
   * driver: 401 and 403 `SmsVerifyAuthenticationError`, 404 and 410 `SmsVerifyNotFoundError`, 429
   * `SmsVerifyQuotaError`, 408 and 504 `SmsVerifyTimeoutError`, 502 and 503
   * `SmsVerifyUnavailableError`, the other 4xx `SmsVerifyRejectedError`, anything else
   * `SmsVerifyProviderError`. A driver checks the provider's own codes first.
   */
  protected classOfStatus(status: number): SmsVerifyErrorClass {
    const known = STATUSES[status];
    if (known !== undefined) {
      return known;
    }
    return status >= 400 && status < 500 ? SmsVerifyRejectedError : SmsVerifyProviderError;
  }

  /** What `.native(...)` gave the driver; `undefined` without it. */
  protected get library(): unknown {
    return this._verifyLibrary;
  }

  /**
   * The native client of an open connection.
   * @throws {SmsVerifyUnavailableError} when the connection is not open.
   */
  protected getOpenNative(op: string): N {
    if (this._native === undefined) {
      throw new SmsVerifyUnavailableError({ connection: this.name, driver: this.tech, op });
    }
    return this._native;
  }

  /**
   * The error of a request the driver's provider cannot take, for `start` and `check`:
   * `throw this.refuse('locale')`.
   */
  protected refuse(field: string, op: SmsVerifyOp = 'send'): SmsVerifyInvalidError {
    return new SmsVerifyInvalidError({ connection: this.name, driver: this.tech, op, field });
  }

  /**
   * The cheapest call that proves the provider answers, for `ping`; nothing by default. `signal`
   * aborts when `callTimeoutMs` ran out.
   */
  protected pingServer(native: N, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    return Promise.resolve(native).then(() => undefined);
  }

  /** Creates the client of the library; reads the options. */
  protected abstract open(): Promise<N>;
  /** Closes the client of the library. */
  protected abstract disconnect(native: N): Promise<void>;
  /**
   * Starts a verification of a checked request at the provider and answers its id. `signal`
   * aborts when `callTimeoutMs` ran out; a driver passes it on to its client.
   */
  protected abstract start(
    native: N,
    wire: WireVerify,
    signal: AbortSignal,
  ): Promise<SmsVerifyStarted>;
  /**
   * Asks the provider about a code and answers where the verification stands: `approved` for the
   * right code, `pending` for a wrong one that may be tried again, `expired` or `failed` when the
   * provider says it is over. A verification the provider does not know is
   * `SmsVerifyNotFoundError` (through `errorClassOf`, or thrown).
   */
  protected abstract check(
    native: N,
    check: SmsVerifyCheck,
    signal: AbortSignal,
  ): Promise<SmsVerifyStatus>;
  /**
   * The error class of a library error; `undefined` for `SmsVerifyProviderError`. `op` is the
   * operation that failed (`send`, `check`, `ping`, ...): the same answer can mean another thing
   * by it (a 404 at `send` is the address, at `check` a verification that is not known).
   */
  protected abstract errorClassOf(e: unknown, op: string): SmsVerifyErrorClass | undefined;

  /**
   * The provider's code of a library error (`60203`), the `reason` of the mapped class; never a
   * message, a number or a code of a verification. None by default.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the default reads nothing; drivers override it
  protected errorReasonOf(_e: unknown): string | undefined {
    return undefined;
  }

  /**
   * The request as drivers get it.
   * @throws {SmsVerifyInvalidError} with the `field`.
   */
  private _wireOf(request: SmsVerifyRequest): WireVerify {
    const channel = request.channel ?? 'sms';
    if (!this.channels.includes(channel)) {
      throw this.refuse('channel');
    }
    const given = request.to.trim();
    const to =
      channel === 'email' ? (EMAIL.test(given) ? given : undefined) : wireBuilder.phone(given);
    if (to === undefined) {
      throw this.refuse('to');
    }
    const { locale } = request;
    if (locale !== undefined && !LOCALE.test(locale)) {
      throw this.refuse('locale');
    }
    return { to, channel, ...(locale === undefined ? {} : { locale }) };
  }

  /** Reports the addresses of `transportOf` to the transport policy of `@leyyo/core`. */
  private _reportTransport(options: O): void {
    const prefix = `SMS_VERIFY_${this.tech.replace(/-/g, '_').toUpperCase()}`;
    for (const i of this.transportOf(options)) {
      if (i.address.trim() === '') {
        continue;
      }
      transportPolicy.check({
        kind: this.tech,
        name: this.name,
        address: i.address,
        tls: i.tls ?? (/^(https|wss):/i.test(i.address) ? 'verified' : 'none'),
        hasCredentials: i.hasCredentials ?? true,
        insecure: options.insecure,
        setting: `the address of the verification connection (${prefix}_*), or ${prefix}_INSECURE_REASON`,
      });
    }
  }

  private _areaSettings(): SmsVerifyConfig | undefined {
    return config.isLoaded ? config.get(SmsVerifyConfig) : undefined;
  }

  /**
   * Opens the client, or fails as soon as `signal` aborts; a client that still opens after that is
   * closed when it arrives.
   */
  private async _openWithin(signal: AbortSignal | undefined): Promise<N> {
    if (signal === undefined) {
      return this.open();
    }
    const params = { connection: this.name, driver: this.tech, op: 'connect', reason: 'aborted' };
    if (signal.aborted) {
      throw new SmsVerifyUnavailableError(params);
    }
    const aborted = Promise.withResolvers<never>();
    const state = { isAborted: false };
    const onAbort = (): void => {
      state.isAborted = true;
      aborted.reject(new SmsVerifyUnavailableError(params));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const opening = (async () => this.open())();
    try {
      return await Promise.race([opening, aborted.promise]);
    } catch (e) {
      if (state.isAborted) {
        // An open that fails late opened nothing; a client that fails to close is logged.
        void opening.then(
          (late) =>
            Promise.resolve()
              .then(() => this.disconnect(late))
              .catch((f: unknown) => {
                log.warn('a client that opened after its open was aborted failed to close', f, {
                  connection: this.name,
                  driver: this.tech,
                });
              }),
          () => undefined,
        );
      }
      throw e;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** Opens the client and reports it; the work of one `connect`, however many wait for it. */
  private async _connect(signal: AbortSignal | undefined): Promise<void> {
    try {
      this._native = await this._openWithin(signal);
    } catch (e) {
      throw this.mapError(e, 'connect');
    }
    this._verifyOpenedAt = Date.now();
    sourceHookTool.opened(smsVerifyHooks, {
      area: 'smsverify',
      tech: this.tech,
      name: this.name,
      driver: this,
      settings: this._verifySettings,
      options: this.resolved(),
      library: this._verifyLibrary,
      own: this._verifyHooks,
    });
  }

  /**
   * Runs a call: fails at once while an optional connection is known to be down, opens a
   * connection left for its first use once the request is checked (`native()`), maps the
   * library's errors, tells the connection the result and counts it in `smsVerifyMetrics`.
   */
  private async _measure<T>(
    op: SmsVerifyOp,
    work: (native: () => Promise<N>) => Promise<T>,
  ): Promise<T> {
    const connection = connections.find('smsverify', this.name);
    connection?.assertUp();
    const startedAt = performance.now();
    try {
      // The request is checked first: an invalid one never opens the connection.
      const result = await work(async () => {
        if (connection !== undefined && !this.isConnected) {
          // Concurrent first calls share one open.
          await connection.ensureOpen();
        }
        return this.getOpenNative(op);
      });
      smsVerifyMetrics.measured(this.name, op, 'ok', (performance.now() - startedAt) / 1000);
      connection?.report();
      return result;
    } catch (e) {
      const mapped = this._reported(e, op, connection);
      smsVerifyMetrics.measured(
        this.name,
        op,
        OUTCOMES.find(([cls]) => mapped instanceof cls)?.[1] ?? 'error',
        (performance.now() - startedAt) / 1000,
      );
      throw mapped;
    }
  }

  /**
   * The error of an operation, mapped, after telling the connection: only an error of the area's
   * own classes that reached the provider, never a wrong request.
   */
  private _reported(
    e: unknown,
    op: string,
    connection: Pick<Connection, 'report'> | undefined,
  ): BaseError {
    const mapped = this.mapError(e, op);
    if (
      !(mapped instanceof SmsVerifyInvalidError) &&
      OUTCOMES.some(([cls]) => mapped instanceof cls)
    ) {
      connection?.report(mapped);
    }
    return mapped;
  }

  /**
   * Runs `work` within `callTimeoutMs`: at the end of it the signal aborts and the call fails
   * with `SmsVerifyTimeoutError`, whatever the driver does after.
   */
  private async _within<T>(op: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const limitMs = this.resolved().callTimeoutMs ?? SMS_VERIFY_CALL_TIMEOUT_MS;
    const controller = new AbortController();
    const running = (async () => work(controller.signal))();
    if (limitMs === 0) {
      return running;
    }
    running.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new SmsVerifyTimeoutError({ connection: this.name, driver: this.tech, op }));
      }, limitMs);
    });
    try {
      return await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }
}
