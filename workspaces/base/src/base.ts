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
import { AsyncLocalStorage } from 'node:async_hooks';
import { SmsAuthenticationError } from './sms-authentication.error.ts';
import { SmsInvalidError } from './sms-invalid.error.ts';
import { SmsInvalidNumberError } from './sms-invalid-number.error.ts';
import { SmsProviderError } from './sms-provider.error.ts';
import { SmsQuotaError } from './sms-quota.error.ts';
import { SmsRejectedError } from './sms-rejected.error.ts';
import { SmsTimeoutError } from './sms-timeout.error.ts';
import { SmsUnavailableError } from './sms-unavailable.error.ts';
import { smsHooks, type SmsHook } from './hooks.ts';
import { SmsConfig } from './config/sms.config.ts';
import { webhookHmac } from '@leyyo/webhook-signature';
import type { SmsNotification, SmsReport, WireReport } from './report.ts';
import { SmsReportSignatureError } from './sms-report-signature.error.ts';
import type {
  SmsDelivery,
  SmsMessage,
  SmsRecipientOutcomes,
  SmsRecipientResult,
  SmsSent,
  WireSender,
  WireSms,
} from './message.ts';
import type { SmsShiftTable } from './sms-shift-table.ts';
import { smsMetrics, type SmsOutcome } from './metrics.ts';
import { wireBuilder } from './wire-builder.ts';
import type { SmsConnectionScope } from './sms-connection-scope.ts';
import { FQN } from './leyyo/namespace.ts';

/** One of the error classes a driver maps the errors of its library to. */
export type SmsErrorClass =
  | typeof SmsUnavailableError
  | typeof SmsAuthenticationError
  | typeof SmsQuotaError
  | typeof SmsTimeoutError
  | typeof SmsRejectedError
  | typeof SmsInvalidNumberError
  | typeof SmsInvalidError
  | typeof SmsProviderError;

const log = logger.named(FQN.of('SmsBase'));

/** The error classes of the package, with the outcome of a send that failed with each. */
const OUTCOMES: readonly (readonly [SmsErrorClass, SmsOutcome])[] = [
  [SmsInvalidError, 'invalid'],
  [SmsInvalidNumberError, 'invalid-number'],
  [SmsRejectedError, 'rejected'],
  [SmsQuotaError, 'quota'],
  [SmsTimeoutError, 'timeout'],
  [SmsUnavailableError, 'unavailable'],
  [SmsAuthenticationError, 'authentication'],
  [SmsProviderError, 'error'],
];

/** The error classes of HTTP statuses an SMS API answers, for `classOfStatus`. */
const STATUSES: Readonly<Record<number, SmsErrorClass>> = {
  400: SmsRejectedError,
  401: SmsAuthenticationError,
  403: SmsAuthenticationError,
  404: SmsRejectedError,
  408: SmsTimeoutError,
  413: SmsRejectedError,
  422: SmsRejectedError,
  429: SmsQuotaError,
  502: SmsUnavailableError,
  503: SmsUnavailableError,
  504: SmsTimeoutError,
};

/**
 * The network codes of a connection that broke once it was made: the message may have reached the
 * provider. Any other network failure (no address, refused, no connection in time) happened
 * before it was sent.
 */
const MAYBE_SENT: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_SOCKET',
]);

/** Where a recipient of a send stands while it runs. */
type RecipientState = 'started' | 'accepted' | 'refused' | 'unknown' | 'unsent';

/** One call of a driver to its provider: the whole send, or one recipient of `deliverEach`. */
interface SendCall {
  readonly signal: AbortSignal;
  /** How much work before the message runs now (`preparing`); above 0 the message has not left. */
  preparations: number;
  /** The last failure of that work; kept per call, since calls may fail with one shared error. */
  failedBefore?: { readonly error: unknown } | undefined;
  /** Whether the message had not left when `signal` aborted; what runs later says nothing. */
  hasNotLeft?: boolean;
}

/** What a send knows of its recipients while it runs, for the error it may throw. */
interface SendProgress {
  /** The call of the whole send, once the driver runs. */
  call?: SendCall | undefined;
  /** The calls of `deliverEach`, by recipient. */
  readonly calls: Map<string, SendCall>;
  /** Whether the driver sends one recipient per call (`deliverEach`). */
  isEach: boolean;
  readonly states: Map<string, RecipientState>;
}

/**
 * How many recipients a driver that sends one recipient per call (`deliverEach`) sends at the
 * same time.
 */
export const SMS_RECIPIENT_CONCURRENCY = 4;

/** The name of an SMS connection created without one. */
export const SMS_DEFAULT_NAME = 'main';

/** How long a send or a ping may take when the options give no `callTimeoutMs`: 1 minute. */
export const SMS_CALL_TIMEOUT_MS = 60_000;

/**
 * The options every driver shares; a driver's options extend them. `0` turns a limit off.
 */
export interface SmsOptions {
  /**
   * The sender of the messages that give none: an alphanumeric sender id (`Velo`), a phone number
   * in E.164 or a short code. Without it a message without `from` goes from the provider's
   * default sender, where the provider has one.
   */
  readonly from?: string | undefined;
  /** How long connecting may take; the driver's default when missing (its README lists it). */
  readonly connectTimeoutMs?: number | undefined;
  /**
   * How long one send or ping may take, the provider's answer included: `SMS_CALL_TIMEOUT_MS`
   * when missing, `0` for no limit. A send that runs out of it fails with `SmsTimeoutError`; the
   * provider may still deliver the message.
   */
  readonly callTimeoutMs?: number | undefined;
  /**
   * Whether the connection opens at start. Off by default (on for the memory driver): it opens on
   * its first send (or `ping`, `connect`), so its client is made, its library loaded and a wrong
   * secret shown only then. Its config is still read and checked at start. `SMS_EAGER` wins over
   * it.
   */
  readonly eager?: boolean | undefined;
  /**
   * How long the client of the connection lives: `process` (default), one client for the process;
   * `request`, one client per request, only on a driver that runs per request
   * (`connectionScopes`), else a developer error (`leyyo.sms.unsupported-scope`). Given in code
   * only: no driver config reads it, as it follows the runtime, not the deployment.
   * It never opens at start: with `eager: true` or `SMS_EAGER=true` the request scope is a
   * developer error (`leyyo.sms.eager-request`).
   */
  readonly connectionScope?: SmsConnectionScope | undefined;
  /**
   * The exception of the connection from the transport policy of `@leyyo/core` (`transportPolicy`,
   * common-1660): an address of the driver that leaves the machine without verified TLS (an
   * `http://` base URL or endpoint off loopback) is refused at attach, or at start for a config,
   * unless the connection has `insecure: { reason }` (`SMS_<DRIVER>_INSECURE_REASON`). The
   * reason is required in `staging` and `production`; every exception is warned about once and
   * listed in the health output (`transport-exceptions`).
   */
  readonly insecure?: TransportInsecure | undefined;
}

/**
 * An address a driver opens, as it reports it to the transport policy of `@leyyo/core`
 * (`transportOf`).
 */
export interface SmsTransport {
  /** The URL or `host[:port]` the driver connects to, after its defaults. */
  readonly address: string;
  /**
   * How it is protected as the driver opens it; read from the scheme when missing: `https:` (and
   * `wss:`) is `verified`, anything else `none`.
   */
  readonly tls?: TransportTls | undefined;
  /** Whether it carries credentials (a key, a token, a signature); `true` when missing. */
  readonly hasCredentials?: boolean | undefined;
}

/**
 * Where a connection takes its settings from, given by its setup: the options themselves, or the
 * config section to read them from at bootstrap (`SourceSettings` of `@leyyo/core`).
 */
export type SmsSettings<O extends object, C extends object> = SourceSettings<O, C>;

/**
 * What only the packages of leyyo use of a connection (`nam.1.6`).
 * @internal
 */
export interface SmsBaseLeyyo<O> {
  /** The options of the connection, read from its config on the first call (after the load). */
  options(): O;
  /** What `.native(...)` gave the driver; `undefined` without it. */
  readonly library: unknown;
  /**
   * Whether the connection opens at start: `SMS_EAGER`, else its own `eager`. Reads its options
   * (after the config load).
   */
  isEager(): boolean;
  /**
   * Reads the options and checks their sender, without opening: `SmsHost` calls it at start, so a
   * wrong config stops the start also for a connection that opens on its first send.
   * @throws {ConfigLoadError}, {DeveloperError} `leyyo.sms.wrong-from`.
   */
  check(): void;
}

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** The scopes of a driver that opens one client for the process. */
const PROCESS_SCOPE: readonly SmsConnectionScope[] = Object.freeze(['process']);

/**
 * A named connection to an SMS provider: the HTTP API of a provider (Twilio, Vonage, Netgsm) or
 * the messaging service of a cloud (AWS End User Messaging, Azure Communication Services). `send` checks the message and turns it into a `WireSms` before
 * the driver gets it, so every driver gets the same input and no invalid message reaches a
 * provider; the base gives every driver the same setup, lifecycle, health check, call limit,
 * metrics and error mapping. It opens on its first send (at bootstrap when it is eager) and the
 * lifecycle closes it at shutdown.
 */
export abstract class SmsBase<
  N = unknown,
  O extends SmsOptions = SmsOptions,
  C extends object = O,
> {
  /**
   * The setup of the connection `main`, configured: `{Driver}.configure({ ... })`. The steps after
   * it (`.native(...)`, `.hook(...)`) chain; `.attach()` is optional: it builds the connection there
   * and returns it, else the connection is built when the application starts.
   */
  static configure<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    value: Parameters<S['configure']>[0],
  ): S {
    return this.create().configure(value);
  }

  /** The setup of a connection with a name, configured next: `{Driver}.named('alerts').configure({ ... })`. */
  static named<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    name: string,
  ): Pick<S, 'configure'> {
    const setup = this.create(name);
    return { configure: (value) => setup.configure(value) };
  }

  /**
   * What the driver does with its provider: `outbound` for an SMS connection (it only sends; the
   * delivery reports come through the HTTP server, not through the connection). Read by `SmsHost`
   * to decide when the connection opens (`connections.start` of `@leyyo/core`): at start only when
   * it is eager, else on its first send. Something inbound mounted on it is a developer error at
   * start.
   */
  static direction: ConnectionDirection = 'outbound';

  /**
   * Whether a connection of the driver opens at start when neither its own `eager` (option or
   * key) nor the area's `_EAGER` key says: off, so it opens on its first use. A memory driver
   * says `true`: it loads no library and opens nothing real, so its `native` reads right after
   * the start; `eager: false` still makes it open on its first use.
   */
  static defaultEager = false;

  /** The name of the connection, unique among the SMS connections of the process. */
  readonly name: string;
  /** The driver, e.g. `twilio`. */
  readonly tech: string;
  /**
   * The characters a sender id may hold through this driver beyond letters `A-Z` / `a-z`, digits
   * and spaces, e.g. `.` for a header registered as `VELO A.S`. Empty by default: a driver lists
   * only what its provider is known to take, with the source in its README, so a sender its
   * provider would refuse fails before the call (and at connect for the `from` of the options).
   */
  readonly senderChars: readonly string[] = [];
  /**
   * The national shift table this driver's provider sends texts with, so the parts of a text are
   * counted as the provider bills them (`counted` of the wire, `sms_segments_total`): `turkish` for
   * the Turkish providers, which send `ç ğ ı ş Ğ İ Ş` as GSM-7 with the Turkish single shift table.
   * None by default.
   */
  readonly shiftTable: SmsShiftTable | undefined = undefined;
  private readonly _smsSettings: SmsSettings<O, C>;
  private readonly _smsLibrary: unknown;
  /** The connection's own hooks, from `.hook(...)` of its setup. */
  private readonly _smsHooks: HookSet<SmsHook> | undefined;
  private _smsResolved: O | undefined;
  /** The sender of the options, checked when the connection opens. */
  private _smsFrom: WireSender | undefined;
  private _smsLeyyo: SmsBaseLeyyo<O> | undefined;
  private _native: N | undefined;
  /** The connect on its way: a second `connect` joins it, `close` waits for it. */
  private _smsConnecting: Promise<void> | undefined;
  /** When the connection opened, epoch milliseconds, for the `closed` hook. */
  private _smsOpenedAt = 0;
  /** What each running send knows of its recipients, by its wire. */
  private readonly _smsProgress = new WeakMap<WireSms, SendProgress>();
  /** The errors that carry the counts of a send. */
  private readonly _counted = new WeakSet<BaseError>();
  /** The call that is running, for `preparing`. */
  private readonly _sendCall = new AsyncLocalStorage<SendCall>();
  /** The running login of a client (`sharedLogin`). */
  private readonly _logins = new WeakMap<object, Promise<unknown>>();

  /**
   * Takes the driver, the name, where the settings come from and what `.native(...)` gave,
   * and the hooks `.hook(...)` gave. Options given in code are checked here; a config when it is
   * read.
   * @throws {DeveloperError} `leyyo.sms.invalid-name`, `leyyo.sms.unsupported-scope`,
   * `leyyo.sms.eager-request`.
   */
  protected constructor(
    tech: string,
    name: string | undefined,
    settings: SmsSettings<O, C>,
    library?: unknown,
    hooks?: HookSet<SmsHook>,
  ) {
    const given = name ?? SMS_DEFAULT_NAME;
    if (!NAME.test(given)) {
      throw new DeveloperError('leyyo.sms.invalid-name', 'An SMS connection name is kebab-case', {
        name: given,
        hint: 'The name keys the connection in the pool, its config prefix and its metrics; it is lowercase kebab-case.',
        fix: "Give a kebab-case name: SmsTwilio.named('alerts').configure({ ... }), or leave it out for 'main'.",
      });
    }
    this.tech = tech;
    this.name = given;
    this._smsSettings = settings;
    this._smsLibrary = library;
    this._smsHooks = hooks;
    if ('options' in settings) {
      this._checkScope(settings.options);
      this._reportTransport(settings.options);
    }
  }

  /**
   * The view of the connection for the packages of leyyo.
   * @internal
   */
  get $leyyo(): SmsBaseLeyyo<O> {
    this._smsLeyyo ??= {
      options: () => this.resolved(),
      library: this._smsLibrary,
      isEager: () =>
        !this._isPerRequest(this._areaSettings()?.eager) &&
        (this._areaSettings()?.eager ??
          (this.resolved().eager ??
            (this.constructor as { defaultEager?: boolean }).defaultEager) === true),
      check: () => {
        this._checkedFrom();
      },
    };
    return this._smsLeyyo;
  }

  /**
   * The client of the driver's library (a transport, an `HttpClient`), for what Leyyo does not
   * offer. With `connectionScope` `process` it is one object for the process; with `request` it may
   * be the client of the current request only: read it where it is used, never keep it in a field
   * or across requests (Workers refuse a socket of another request).
   * @throws {DeveloperError} `leyyo.sms.not-open` before `connect`.
   */
  get native(): N {
    if (this._native === undefined) {
      throw new DeveloperError(
        'leyyo.sms.not-open',
        'The native client exists once the connection is open',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The client of the library is made when the connection opens: on its first send, at bootstrap for an eager one, or by connect().',
          fix: 'Await connection.connect() before reading native, read it after a send, or open the connection at start with .configure({ eager: true }) (SMS_EAGER=true).',
        },
      );
    }
    return this._native;
  }

  /** What the driver does with its provider: the `static direction` of its class. */
  get direction(): ConnectionDirection {
    return (this.constructor as { direction?: ConnectionDirection }).direction ?? 'outbound';
  }

  /**
   * How long the client of the connection lives: `process` (default), one client opened once and
   * shared by every send until shutdown, so `native` is the same object for every send; `request`,
   * one client per request (an edge driver), so `native` belongs to the request that reads it and
   * is never kept beyond it. Read from the options, so after the config is loaded for a config
   * source.
   */
  get connectionScope(): SmsConnectionScope {
    return this._scopeOf(this.resolved());
  }

  /**
   * The connection scopes the driver runs: `process` only; a driver that opens a client per
   * request adds `request`. Asked while the connection is built, so a getter, never a field.
   */
  protected get connectionScopes(): readonly SmsConnectionScope[] {
    return PROCESS_SCOPE;
  }

  /** Whether the connection is open. */
  get isConnected(): boolean {
    return this._native !== undefined;
  }

  /**
   * Sends a message: checks it, turns it into a `WireSms` (the sender resolved, the numbers in
   * E.164 and once each, the text counted), and gives it to the driver within `callTimeoutMs`.
   * Answers the result of every recipient: a provider may take some and refuse others. Counted in
   * `smsMetrics` by its outcome, the parts of the accepted recipients in `sms_segments_total`.
   * An error once the message is checked carries what became of each recipient in
   * `sensitive['recipients']` (`SmsRecipientOutcomes`): send again only to its `unsent`, never to
   * `accepted`, never blindly to `unknown`.
   * @throws {SmsInvalidError} for a wrong message, before anything is sent;
   * {SmsUnavailableError} when the connection is not open or down; {SmsRejectedError} when the
   * provider refused every recipient; the other error classes, mapped from the library's error.
   */
  send(message: SmsMessage): Promise<SmsSent> {
    return this._measure(async (connection) => {
      // A connection left for its first use opens on it, after the message is checked.
      const isOpening = connection !== undefined && !this.isConnected;
      const wire = wireBuilder.build(message, {
        name: this.name,
        driver: this.tech,
        from: isOpening ? this._checkedFrom() : this._smsFrom,
        senderChars: this.senderChars,
        shiftTable: this.shiftTable,
      });
      const progress: SendProgress = { isEach: false, states: new Map(), calls: new Map() };
      this._smsProgress.set(wire, progress);
      try {
        if (isOpening) {
          // Concurrent first sends share one open.
          await connection.ensureOpen();
        }
        const native = this.getOpenNative('send');
        const delivery = await this._within('send', (signal) => {
          progress.call = { signal, preparations: 0 };
          // Read as the time runs out: the work before a message ends with it.
          signal.addEventListener('abort', () => {
            for (const call of [progress.call, ...progress.calls.values()]) {
              if (call !== undefined) {
                call.hasNotLeft = call.preparations > 0;
              }
            }
          });
          return this._sendCall.run(progress.call, () => this.deliver(native, wire, signal));
        });
        return this._sentOf(wire, delivery);
      } catch (e) {
        throw this._withRecipients(e, wire, progress);
      } finally {
        this._smsProgress.delete(wire);
      }
    });
  }

  /**
   * The error of a send, mapped, with what became of each recipient in
   * `sensitive['recipients']`, and their counts in `params.recipients`.
   */
  private _withRecipients(e: unknown, wire: WireSms, progress: SendProgress): BaseError {
    const mapped = this.mapError(e, 'send');
    if (mapped instanceof DeveloperError) {
      return mapped;
    }
    // Without a call the connection did not open: the driver never got the message.
    const isBefore = progress.call === undefined;
    const isUnsent = isBefore || this._isUnsent(mapped, e, progress.call);
    const outcomes: Record<keyof SmsRecipientOutcomes, string[]> = {
      accepted: [],
      refused: [],
      unknown: [],
      unsent: [],
    };
    for (const to of wire.to) {
      const state = progress.isEach
        ? (progress.states.get(to) ?? 'unsent')
        : mapped instanceof SmsRejectedError && !isBefore
          ? 'refused'
          : isUnsent
            ? 'unsent'
            : 'unknown';
      // A call still running when the send failed (a timeout) may have reached the provider,
      // unless it was still at its login.
      const running = this._hasNotLeft(progress.calls.get(to)) ? 'unsent' : 'unknown';
      outcomes[state === 'started' ? running : state].push(to);
    }
    const own = this._ownError(mapped);
    Object.assign(own.sensitive, { recipients: outcomes });
    own.params = {
      ...own.params,
      recipients: {
        accepted: outcomes.accepted.length,
        refused: outcomes.refused.length,
        unknown: outcomes.unknown.length,
        unsent: outcomes.unsent.length,
      },
    };
    return own;
  }

  /**
   * The error a send may write its counts on: sends that shared a failed open share its error, so
   * the first one takes it and each other one gets a copy.
   */
  private _ownError(e: BaseError): BaseError {
    if (!this._counted.has(e)) {
      this._counted.add(e);
      return e;
    }
    const own = new (e.constructor as typeof BaseError)(e.message, {
      ...e.params,
      $sensitive: { ...e.sensitive },
    });
    own.$causes = e.$causes;
    return own;
  }

  /**
   * Whether a failed call surely never reached the provider's sending: the provider refused it at
   * once (a limit, the credentials, the message), or the connection failed before it was made.
   * A timeout, a connection broken once made, a 5xx or anything else may have sent it.
   */
  private _isUnsent(e: BaseError, raw: unknown, call: SendCall | undefined): boolean {
    if (this._hasNotLeft(call) || this._isPreparing(raw, this._failedBeforeOf(call), 0)) {
      return true;
    }
    if (
      e instanceof SmsInvalidError ||
      e instanceof SmsInvalidNumberError ||
      e instanceof SmsRejectedError ||
      e instanceof SmsQuotaError ||
      e instanceof SmsAuthenticationError
    ) {
      return true;
    }
    if (this._isNeverConnected(e, 0) === true) {
      return true;
    }
    if (!(e instanceof SmsUnavailableError)) {
      return false;
    }
    const code = this._networkCodeOf(e, 0);
    return code !== undefined && !MAYBE_SENT.has(code);
  }

  /** The failure of a call's work before its message; none once the message had left. */
  private _failedBeforeOf(call: SendCall | undefined): SendCall['failedBefore'] {
    return call?.hasNotLeft === false ? undefined : call?.failedBefore;
  }

  /** Whether a call still does the work before its message (`preparing`). */
  private _hasNotLeft(call: SendCall | undefined): boolean {
    return call !== undefined && (call.hasNotLeft ?? call.preparations > 0);
  }

  /** Whether an error, or one of its causes, is the failure of its call's work before the send. */
  private _isPreparing(e: unknown, before: SendCall['failedBefore'], depth: number): boolean {
    if (before === undefined || depth > 5) {
      return false;
    }
    return (
      e === before.error ||
      (e instanceof BaseError && e.$causes.some((c) => this._isPreparing(c, before, depth + 1)))
    );
  }

  /**
   * A token provider whose token is read as work before the message (`preparing`). What the client
   * tells it reaches the one it wraps: the time limit of the call, and with `refuse` a token the
   * service refused; without a `refuse` of the wrapped one there is none, so no client calls it.
   */
  protected preparedToken<T extends string | undefined>(
    provide: () => T | Promise<T>,
  ): () => Promise<T> {
    const read: (...given: unknown[]) => T | Promise<T> = provide;
    const prepared = (...given: unknown[]): Promise<T> => this.preparing(() => read(...given));
    const { refuse } = provide as { readonly refuse?: unknown };
    return typeof refuse === 'function'
      ? Object.assign(prepared, {
          refuse: (token: string): void => {
            Reflect.apply(refuse, provide, [token]);
          },
        })
      : prepared;
  }

  /**
   * Runs work a call needs before its message leaves (reading an access token). When it fails, the
   * message was surely not sent: its recipients are `unsent`, whatever the error says. The same
   * when `callTimeoutMs` runs out while it runs: the call then ends here, and nothing goes.
   */
  protected async preparing<T>(work: () => T | Promise<T>): Promise<T> {
    const call = this._sendCall.getStore();
    if (call !== undefined) {
      call.preparations++;
      call.failedBefore = undefined;
    }
    try {
      const prepared = await work();
      call?.signal.throwIfAborted();
      return prepared;
    } catch (e) {
      if (call !== undefined) {
        call.failedBefore = { error: e };
      }
      throw e;
    } finally {
      if (call !== undefined) {
        call.preparations--;
      }
    }
  }

  /**
   * Runs `login` once for the concurrent calls of a client, as work before the message
   * (`preparing`). It runs with the `signal` of the call that started it: when that one's time ran
   * out, the calls that joined it start a new login instead of failing with it.
   */
  protected sharedLogin<T>(
    native: N & object,
    signal: AbortSignal,
    login: () => Promise<T>,
  ): Promise<T> {
    return this.preparing(async () => {
      for (;;) {
        const joined = this._logins.get(native) as Promise<T> | undefined;
        const running = joined ?? login();
        this._logins.set(native, running);
        try {
          return await running;
        } catch (e) {
          const isTimeout = this.mapError(e, 'send') instanceof SmsTimeoutError;
          if (joined === undefined || signal.aborted || !isTimeout) {
            throw e;
          }
        } finally {
          if (this._logins.get(native) === running) {
            this._logins.delete(native);
          }
        }
      }
    });
  }

  /**
   * Whether the error that carries a network code proves, by a field, that its connection was
   * never made: `syscall: 'connect'`, or a TLS handshake the server cut (Node adds the
   * `localAddress` option to that one only). An aggregate (one error per address) proves it when
   * all of its errors do. `undefined` when no error carries a code.
   */
  private _isNeverConnected(e: unknown, depth: number): boolean | undefined {
    if (typeof e !== 'object' || e === null || depth > 5) {
      return undefined;
    }
    const { code, syscall, cause, errors } = e as Partial<Record<string, unknown>>;
    if (Array.isArray(errors) && errors.length > 0) {
      return errors.every((i) => this._isNeverConnected(i, depth + 1) === true);
    }
    // The innermost error tells: a library copies the code to its own error, not the fields.
    for (const inner of e instanceof BaseError ? e.$causes : [cause]) {
      const found = this._isNeverConnected(inner, depth + 1);
      if (found !== undefined) {
        return found;
      }
    }
    return typeof code === 'string' && networkErrors.codes.has(code)
      ? syscall === 'connect' || (syscall === undefined && 'localAddress' in e)
      : undefined;
  }

  /** The network code of an error or of its causes, at most 5 levels deep. */
  private _networkCodeOf(e: unknown, depth: number): string | undefined {
    if (depth > 5) {
      return undefined;
    }
    if (e instanceof BaseError) {
      const own = e.sensitive['code'];
      if (typeof own === 'string' && networkErrors.codes.has(own)) {
        return own;
      }
      for (const cause of e.$causes) {
        const code = this._networkCodeOf(cause, depth + 1);
        if (code !== undefined) {
          return code;
        }
      }
    }
    return networkErrors.codeOf(e);
  }

  /**
   * Opens the connection: `SmsHost` calls it at bootstrap for an eager one, else its first send
   * does, after the config is loaded. Does nothing when it is open; a call while one opens waits
   * for that one.
   * @throws {DeveloperError} `leyyo.sms.wrong-from` for a `from` of the options that is no
   * sender id, phone number or short code; {SmsUnavailableError} and the other error classes, mapped from the library's error.
   * @param signal aborts the open (the deadline of a shared first open, `CONNECTIONS_OPEN_TIMEOUT_MS`
   * of `@leyyo/core`): it fails at once, so the next call opens again, and a client that opens
   * anyway is closed.
   */
  async connect(signal?: AbortSignal): Promise<void> {
    if (this._native !== undefined) {
      return;
    }
    // A missing or wrong config is the config's error, never one of the provider.
    this._smsFrom = this._checkedFrom();
    // One open at a time: concurrent calls share it, so the driver never opens two clients.
    const connecting = (this._smsConnecting ??= this._smsConnect(signal));
    try {
      await connecting;
    } finally {
      if (this._smsConnecting === connecting) {
        this._smsConnecting = undefined;
      }
    }
  }

  /**
   * Closes the connection; the lifecycle calls it at shutdown. Does nothing when it is closed. A
   * connect on its way is waited for, and the client it opened is closed.
   * @throws {SmsProviderError} and the other error classes, mapped from the library's error.
   */
  async close(): Promise<void> {
    // A connect on its way ends first, so the client it opens is closed here, never left open.
    await this._smsConnecting?.catch(() => undefined);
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
      sourceHookTool.closed(smsHooks, {
        area: 'sms',
        tech: this.tech,
        name: this.name,
        openedAt: this._smsOpenedAt,
        own: this._smsHooks,
      });
    }
  }

  /**
   * The health check: the driver's cheapest call that proves the provider answers, within
   * `callTimeoutMs`; a driver without one only checks that the connection is open.
   * A connection left for its first use opens first (the health check does not run it then).
   * @throws {SmsUnavailableError} when the connection is not open, and the other error classes,
   * mapped from the library's error.
   */
  async ping(): Promise<void> {
    const connection = connections.find('sms', this.name);
    try {
      // A connection left for its first use opens here; concurrent first pings share one open.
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
   * Turns an error of the library into an error class of the package, the original as its cause;
   * for errors of the native client. An error of the package's classes and a `DeveloperError` come
   * back as they are; another error of the platform (an error of `HttpClient` of `@leyyo/http`)
   * goes through the driver's `errorClassOf` first, and comes back as it is when the driver does
   * not map it.
   */
  mapError(e: unknown, op = 'native'): BaseError {
    if (e instanceof DeveloperError || OUTCOMES.some(([cls]) => e instanceof cls)) {
      return e as BaseError;
    }
    const cls = this.errorClassOf(e);
    if (cls !== undefined) {
      // The class takes none of the library error's params (its URL, its status): only these.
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
      : SmsProviderError.from(e, { connection: this.name, driver: this.tech, op });
  }

  /**
   * The addresses the driver opens with `options`, after its defaults, for the transport policy of
   * `@leyyo/core` (common-1660): checked at attach for options given in code, when the config is
   * read for a config section (at start). None by default: a driver without a network, or one that
   * checks its own connection.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the default reads nothing; drivers override it
  protected transportOf(_options: O): readonly SmsTransport[] {
    return [];
  }

  /**
   * The `insecure` option of the connection for an `HttpClient` of `@leyyo/http`, which checks its
   * `baseUrl` again when it is made: spread into its options, empty without an exception.
   */
  protected insecureOption(): { readonly insecure?: TransportInsecure } {
    const { insecure } = this.resolved();
    return insecure?.reason === undefined ? {} : { insecure };
  }

  /**
   * Reports the addresses of `transportOf` to the transport policy of `@leyyo/core`.
   * @throws {DeveloperError} `leyyo.core.transport.refused` off loopback without verified TLS and
   * without an exception, `leyyo.core.transport.no-reason` for one without a reason in `staging` or
   * `production`.
   */
  private _reportTransport(options: O): void {
    const prefix = `SMS_${this.tech.replace(/-/g, '_').toUpperCase()}`;
    for (const i of this.transportOf(options)) {
      if (i.address.trim() === '') {
        // A missing address is the driver's own error, at its open.
        continue;
      }
      transportPolicy.check({
        kind: this.tech,
        name: this.name,
        address: i.address,
        tls: i.tls ?? (/^(https|wss):/i.test(i.address) ? 'verified' : 'none'),
        hasCredentials: i.hasCredentials ?? true,
        insecure: options.insecure,
        setting: `the address of the SMS connection (${prefix}_*), or ${prefix}_INSECURE_REASON`,
      });
    }
  }

  /**
   * The options, resolved once: those given in code, or the values of the config, read after the
   * config is loaded. Drivers read them when they open, never in their constructor.
   * @throws {ConfigLoadError}, {DeveloperError} `leyyo.core.config.wrong-config`,
   * `leyyo.sms.unsupported-scope`, `leyyo.sms.eager-request`.
   */
  protected resolved(): O {
    if (this._smsResolved === undefined) {
      const read = sourceSettings.read(this._smsSettings, { area: 'sms', name: this.name });
      const options = 'options' in read ? read.options : this.toOptions(read.config);
      if (!('options' in read)) {
        // Options in code were checked at attach; a driver may turn the config's values.
        this._checkScope(options);
        this._reportTransport(options);
      }
      this._smsResolved = options;
    }
    return this._smsResolved;
  }

  /**
   * The options of a config: the config itself by default, since the config class implements the
   * options interface (`C` = `O`). A driver whose config differs (`dsr.3.5`) turns it here.
   */
  protected toOptions(values: C): O {
    return values as unknown as O;
  }

  /** Whether `code` is one of Node's codes for a server that cannot be reached (`networkErrors`). */
  protected isNetworkCode(code: unknown): boolean {
    return typeof code === 'string' && networkErrors.codes.has(code);
  }

  /**
   * The error class of an HTTP status of an SMS API, for the `errorClassOf` of an HTTP driver:
   * 401 and 403 `SmsAuthenticationError`, 429 `SmsQuotaError`, 408 and 504
   * `SmsTimeoutError`, 502 and 503 `SmsUnavailableError`, the other 4xx `SmsRejectedError`
   * (the base checked the message, so the provider refused it), anything else
   * `SmsProviderError`. A driver checks the provider's own error names first.
   */
  protected classOfStatus(status: number): SmsErrorClass {
    const known = STATUSES[status];
    if (known !== undefined) {
      return known;
    }
    return status >= 400 && status < 500 ? SmsRejectedError : SmsProviderError;
  }

  /**
   * Warns once per key that the driver sets these settings itself, over what `.native(...)` gave.
   * @param native the settings given to `.native(...)`.
   * @param owned the keys the driver sets.
   */
  protected warnOwned(native: object, owned: readonly string[]): void {
    const given = native as Readonly<Record<string, unknown>>;
    for (const key of owned) {
      if (given[key] !== undefined) {
        log.warn('an option of .native(...) is overridden by the options', {
          option: key,
          connection: this.name,
          driver: this.tech,
        });
      }
    }
  }

  /** What `.native(...)` gave the driver; `undefined` without it. */
  protected get library(): unknown {
    return this._smsLibrary;
  }

  /**
   * The native client of an open connection.
   * @throws {SmsUnavailableError} when the connection is not open.
   */
  protected getOpenNative(op: string): N {
    if (this._native === undefined) {
      throw new SmsUnavailableError({ connection: this.name, driver: this.tech, op });
    }
    return this._native;
  }

  /**
   * The cheapest call that proves the provider answers, for `ping`; nothing by default, for an
   * API without a free call. `signal` aborts when `callTimeoutMs` ran out.
   */
  protected pingServer(native: N, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    return Promise.resolve(native).then(() => undefined);
  }

  /**
   * Creates the client of the library and connects; reads the options. `connect` calls it, on the
   * first send unless the connection is eager. A driver loads a heavy library here
   * (`await import(...)`, types with `import type`), so an application whose connection never
   * opens never loads it.
   */
  protected abstract open(): Promise<N>;
  /** Closes the client of the library. */
  protected abstract disconnect(native: N): Promise<void>;
  /**
   * Sends a checked message through the client and answers the result of every recipient and the
   * id of the sending, when the provider gives one. `signal` aborts when `callTimeoutMs` ran out;
   * a driver passes it on to its client.
   */
  protected abstract deliver(native: N, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery>;

  /**
   * The reports of a delivery report of the provider, after its signature (or the secret of its
   * address) was checked; a driver without delivery reports leaves it out. It throws
   * `refuseReport(reason)` for one that cannot be verified.
   */
  protected reportsOf?(wire: WireReport): readonly SmsReport[] | Promise<readonly SmsReport[]>;

  /**
   * Whether the driver reads the delivery reports of its provider, so `report` works: what an
   * application that sends over any attached driver asks before it gives the provider a callback
   * address. It says nothing about the options: a driver may still need its `reportSecret`.
   */
  get canReport(): boolean {
    return this.reportsOf !== undefined;
  }

  /**
   * Reads a delivery report (the provider's webhook): checks its signature, or the secret of the
   * address it came to, then answers one `SmsReport` per message and recipient in it, the same for
   * every provider. Needs no open connection, only the options. A report may come twice, and out of
   * order; act on the latest `at` of a `messageId`.
   * @throws {SmsReportSignatureError} (401) for a report that cannot be verified, a body that cannot
   * be read included; {DeveloperError} `leyyo.sms.report.unsupported` for a driver without
   * delivery reports.
   */
  async report(notification: SmsNotification): Promise<readonly SmsReport[]> {
    if (this.reportsOf === undefined) {
      throw new DeveloperError(
        'leyyo.sms.report.unsupported',
        `The ${this.tech} driver reads no delivery reports`,
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Delivery reports are read by the drivers whose README has a "Delivery reports" section.',
          fix: 'Point the delivery reports of this provider elsewhere, or read them by hand.',
        },
      );
    }
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(notification.headers)) {
      const first = typeof value === 'string' ? value : value?.[0];
      if (first !== undefined) {
        headers[name.toLowerCase()] = first;
      }
    }
    const bytes =
      typeof notification.body === 'string'
        ? new TextEncoder().encode(notification.body)
        : notification.body;
    return this.reportsOf({
      url: notification.url,
      headers,
      body:
        typeof notification.body === 'string' ? notification.body : new TextDecoder().decode(bytes),
      bytes,
    });
  }

  /** The error of a delivery report that cannot be verified, for `reportsOf`. */
  protected refuseReport(reason: string): SmsReportSignatureError {
    return new SmsReportSignatureError({ connection: this.name, driver: this.tech, reason });
  }

  /**
   * The fields of a form body (`application/x-www-form-urlencoded`), each once (the first value).
   */
  protected reportFormOf(wire: WireReport): Readonly<Record<string, string>> {
    const fields: Record<string, string> = {};
    for (const [key, value] of new URLSearchParams(wire.body)) {
      if (!Object.hasOwn(fields, key)) {
        fields[key] = value;
      }
    }
    return fields;
  }

  /** The JSON body as an object; `refuseReport` for anything else. */
  protected reportJsonOf(wire: WireReport): Readonly<Record<string, unknown>> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(wire.body);
    } catch {
      throw this.refuseReport('a body that is no JSON');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw this.refuseReport('a body that is no JSON object');
    }
    return parsed as Readonly<Record<string, unknown>>;
  }

  /**
   * Checks the secret of the address of a provider that signs nothing (Infobip, Sinch): the
   * query parameter `secret` of the callback address equals `expected`, in constant time.
   * @throws {SmsReportSignatureError} for another or none; {DeveloperError}
   * `leyyo.sms.report.no-secret` when the options give no secret.
   */
  protected checkReportSecret(wire: WireReport, expected: string | undefined): void {
    if (expected === undefined || expected === '') {
      throw new DeveloperError(
        'leyyo.sms.report.no-secret',
        `Delivery reports of ${this.tech} need a secret in their address`,
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The provider signs no delivery report; a secret in the callback address keeps forged reports out.',
          fix: 'Set reportSecret of the connection and give the provider the callback address with ?secret=<the same value>.',
        },
      );
    }
    const query = wire.url === undefined ? undefined : new URL(wire.url, 'http://report.invalid');
    if (!webhookHmac.isEqual(expected, query?.searchParams.get('secret') ?? undefined)) {
      throw this.refuseReport('the secret of the address does not match');
    }
  }

  /**
   * For a provider that takes one recipient per call: runs `one` for every recipient,
   * `SMS_RECIPIENT_CONCURRENCY` at a time. A recipient whose call fails with
   * `SmsInvalidNumberError` or `SmsRejectedError` (mapped by `errorClassOf`) is refused with the
   * provider's code as its `reason` (`errorReasonOf`), else the class name. Any other error stops
   * the sending: no recipient is started after it, the calls on their way end, and it is thrown
   * with what became of each recipient (`send` puts it in `sensitive['recipients']`), so a send
   * again goes only to those never sent. When every recipient fails, the first error is thrown.
   */
  protected async deliverEach(
    wire: WireSms,
    signal: AbortSignal,
    one: (to: string, signal: AbortSignal) => Promise<SmsRecipientResult>,
  ): Promise<SmsDelivery> {
    const progress = this._smsProgress.get(wire);
    if (progress !== undefined) {
      progress.isEach = true;
    }
    const results: SmsRecipientResult[] = [];
    const errors: BaseError[] = [];
    const queue = [...wire.to.entries()];
    let stop: BaseError | undefined;
    const worker = async (): Promise<void> => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        signal.throwIfAborted();
        const [index, to] = next;
        const call: SendCall = { signal, preparations: 0 };
        progress?.calls.set(to, call);
        progress?.states.set(to, 'started');
        try {
          const result = await this._sendCall.run(call, () => one(to, signal));
          results[index] = result;
          progress?.states.set(to, result.isAccepted ? 'accepted' : 'refused');
        } catch (e) {
          const mapped = this.mapError(e, 'send');
          if (!(mapped instanceof SmsInvalidNumberError || mapped instanceof SmsRejectedError)) {
            progress?.states.set(to, this._isUnsent(mapped, e, call) ? 'unsent' : 'unknown');
            // No recipient starts after it; the calls on their way end and say what they did.
            queue.length = 0;
            stop ??= mapped;
            return;
          }
          progress?.states.set(to, 'refused');
          errors.push(mapped);
          const reason = mapped.params['reason'];
          results[index] = {
            to,
            isAccepted: false,
            reason: typeof reason === 'string' ? reason : mapped.constructor.name,
          };
        }
      }
    };
    const workers = Math.min(SMS_RECIPIENT_CONCURRENCY, wire.to.length);
    await Promise.all(Array.from({ length: workers }, async () => worker()));
    if (stop !== undefined) {
      throw stop;
    }
    const [first] = errors;
    if (first !== undefined && errors.length === wire.to.length) {
      throw first;
    }
    return { results };
  }

  /** The error class of a library error; `undefined` for `SmsProviderError`. */
  protected abstract errorClassOf(e: unknown): SmsErrorClass | undefined;

  /**
   * The provider's code of a library error (`21610`, `isv.MOBILE_NUMBER_ILLEGAL`), the `reason`
   * of the mapped class and of a refused recipient of `deliverEach`, which a caller sees; never a
   * message, a number or a text of the message. None by default.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the default reads nothing; drivers override it
  protected errorReasonOf(_e: unknown): string | undefined {
    return undefined;
  }

  /**
   * The sender of the options, checked.
   * @throws {ConfigLoadError}, {DeveloperError} `leyyo.sms.wrong-from`.
   */
  private _checkedFrom(): WireSender | undefined {
    return this._fromOf(this.resolved().from);
  }

  /** `SMS_EAGER`, once the config is loaded. */
  /**
   * Refuses a `connectionScope` the driver does not run, and `eager: true` with the request scope.
   * @throws {DeveloperError} `leyyo.sms.unsupported-scope`, `leyyo.sms.eager-request`.
   */
  private _checkScope(options: O): void {
    const scope = this._scopeOf(options);
    if (this.connectionScopes.includes(scope)) {
      if (scope === 'request' && options.eager === true) {
        this._refuseEagerRequest('eager: true');
      }
      return;
    }
    const driver = this.constructor.name;
    throw new DeveloperError(
      'leyyo.sms.unsupported-scope',
      `${driver} (${this.name}) does not run with the connection scope ${scope}`,
      {
        connection: this.name,
        driver: this.tech,
        scope,
        scopes: [...this.connectionScopes],
        hint: 'A client per request is for runtimes that forbid reusing a socket across requests (Cloudflare Workers); the drivers of Node.js open one client for the process.',
        fix: `Leave connectionScope out of the options of ${driver} (process), or use a driver that runs per request.`,
      },
    );
  }

  /** The `connectionScope` of the options; `process` without it. */
  private _scopeOf(options: O): SmsConnectionScope {
    return options.connectionScope ?? 'process';
  }

  /**
   * Whether the connection has the request scope, so nothing opens it at start: its client opens
   * per request.
   * @throws {DeveloperError} `leyyo.sms.eager-request` when `SMS_EAGER` (`area`) turns it on.
   */
  private _isPerRequest(area: boolean | undefined): boolean {
    if (this._scopeOf(this.resolved()) !== 'request') {
      return false;
    }
    if (area === true) {
      this._refuseEagerRequest('SMS_EAGER=true');
    }
    return true;
  }

  /**
   * Refuses to open a connection with the request scope at start.
   * @throws {DeveloperError} `leyyo.sms.eager-request`.
   */
  private _refuseEagerRequest(given: string): never {
    const driver = this.constructor.name;
    throw new DeveloperError(
      'leyyo.sms.eager-request',
      `${driver} (${this.name}) opens a client per request and cannot open at start (${given})`,
      {
        connection: this.name,
        driver: this.tech,
        given,
        hint: 'With connectionScope request the client opens for each request and closes after it; at start there is no request, so the connection cannot be eager.',
        fix: `Leave eager out of the options of the "${this.name}" connection (or set it false) and unset SMS_EAGER and SMS_<DRIVER>_EAGER, or use connectionScope process.`,
      },
    );
  }

  private _areaSettings(): SmsConfig | undefined {
    return config.isLoaded ? config.get(SmsConfig) : undefined;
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
      throw new SmsUnavailableError(params);
    }
    const aborted = Promise.withResolvers<never>();
    const state = { isAborted: false };
    const onAbort = (): void => {
      state.isAborted = true;
      aborted.reject(new SmsUnavailableError(params));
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
  private async _smsConnect(signal: AbortSignal | undefined): Promise<void> {
    try {
      this._native = await this._openWithin(signal);
    } catch (e) {
      throw this.mapError(e, 'connect');
    }
    this._smsOpenedAt = Date.now();
    sourceHookTool.opened(smsHooks, {
      area: 'sms',
      tech: this.tech,
      name: this.name,
      driver: this,
      settings: this._smsSettings,
      options: this.resolved(),
      library: this._smsLibrary,
      own: this._smsHooks,
    });
  }

  /**
   * The sender of the options, checked.
   * @throws {DeveloperError} `leyyo.sms.wrong-from`.
   */
  private _fromOf(from: string | undefined): WireSender | undefined {
    if (from === undefined) {
      return undefined;
    }
    const sender = wireBuilder.sender(from, this.senderChars);
    if (sender === undefined) {
      throw new DeveloperError(
        'leyyo.sms.wrong-from',
        'The from of an SMS connection is no sender id, phone number or short code',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The from of the options is the sender of every message that gives none: an alphanumeric sender id (at most 11 letters, digits, spaces and the extra characters of the driver, its senderChars), a phone number in E.164 or a short code.',
          senderChars: this.senderChars.join(''),
          fix: "Give a sender: from: 'Velo', '+15550100' or '12345'.",
        },
      );
    }
    return sender;
  }

  /**
   * The answer of a send from what the driver delivered: the lists, the parts of every recipient.
   * @throws {SmsRejectedError} when no recipient was accepted; {SmsProviderError} when the
   * provider gave no id.
   */
  private _sentOf(wire: WireSms, delivery: SmsDelivery): SmsSent {
    const counted = wire.counted?.segments;
    const results = delivery.results.map((r) =>
      r.segments === undefined && counted !== undefined && r.isAccepted
        ? { ...r, segments: counted }
        : r,
    );
    const accepted = results.filter((r) => r.isAccepted).map((r) => r.to);
    const refused = results.filter((r) => !r.isAccepted).map((r) => r.to);
    if (accepted.length === 0) {
      throw new SmsRejectedError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason: results.find((r) => r.reason !== undefined)?.reason,
      });
    }
    const messageId = delivery.batchId ?? results.find((r) => r.isAccepted)?.messageId;
    if (messageId === undefined || messageId === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const segments = results.reduce((sum, r) => sum + (r.isAccepted ? (r.segments ?? 0) : 0), 0);
    smsMetrics.counted(this.name, segments);
    return { messageId, results, accepted, refused };
  }

  /**
   * Runs a send: fails at once while an optional connection is known to be down (uncounted), maps the
   * library's errors, tells the connection the result and counts it in `smsMetrics`.
   */
  private async _measure(
    work: (connection: Connection | undefined) => Promise<SmsSent>,
  ): Promise<SmsSent> {
    const connection = connections.find('sms', this.name);
    // Down: fails at once, before the message is even checked.
    connection?.assertUp();
    const startedAt = performance.now();
    try {
      const sent = await work(connection);
      const outcome = sent.refused.length === 0 ? 'ok' : 'partial';
      smsMetrics.measured(this.name, outcome, (performance.now() - startedAt) / 1000);
      connection?.report();
      return sent;
    } catch (e) {
      const mapped = this._reported(e, 'send', connection);
      smsMetrics.measured(
        this.name,
        this._outcomeOf(mapped),
        (performance.now() - startedAt) / 1000,
      );
      throw mapped;
    }
  }

  /**
   * The error of an operation, mapped, after telling the connection: only an error of the
   * package's own classes that reached the provider, never a wrong message, nor an error that
   * reached the send from elsewhere.
   */
  private _reported(
    e: unknown,
    op: string,
    connection: { report(error?: unknown): void } | undefined,
  ): BaseError {
    const mapped = this.mapError(e, op);
    if (!(mapped instanceof SmsInvalidError) && OUTCOMES.some(([cls]) => mapped instanceof cls)) {
      connection?.report(mapped);
    }
    return mapped;
  }

  /**
   * Runs `work` within `callTimeoutMs`: at the end of it the signal aborts and the call fails with
   * `SmsTimeoutError`, whatever the driver does after.
   */
  private async _within<T>(op: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const limitMs = this.resolved().callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    const controller = new AbortController();
    // A driver that throws before its promise fails the same way.
    const running = (async () => work(controller.signal))();
    if (limitMs === 0) {
      return running;
    }
    // A late failure of the driver, after the limit, is not left unhandled.
    running.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new SmsTimeoutError({ connection: this.name, driver: this.tech, op }));
      }, limitMs);
    });
    try {
      return await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The outcome label of a failed send. */
  private _outcomeOf(e: BaseError): SmsOutcome {
    return OUTCOMES.find(([cls]) => e instanceof cls)?.[1] ?? 'error';
  }
}
