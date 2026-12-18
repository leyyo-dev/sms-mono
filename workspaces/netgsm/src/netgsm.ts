import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  smsSegmentTool,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsSettings,
  type WireSms,
  type SmsTransport,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_NETGSM_BASE_URL,
  SmsNetgsmConfig,
  type SmsNetgsmEncoding,
  type SmsNetgsmOptions,
} from './config/netgsm.config.ts';

/** The setup of `SmsNetgsm`: `.configure(...)`, `.attach()`. */
export class SmsNetgsmSetup extends SmsSetup<SmsNetgsm, SmsNetgsmOptions> {}

/** The most recipients of one message: Netgsm lists at most 100 refused records in its answer. */
export const SMS_NETGSM_MAX_RECIPIENTS = 100;

/** The answer of `POST /auth/v3/token`. */
interface NetgsmToken {
  readonly access_token?: unknown;
  readonly expires_in?: unknown;
}

/** A record Netgsm refused, in the answer of `POST /sms/v3/send` and of its 422. */
interface NetgsmRejected {
  readonly index?: unknown;
  readonly reason?: unknown;
}

/** The answer of `POST /sms/v3/send`, and the body of its errors (`code`, `message`). */
interface NetgsmAnswer {
  readonly jobId?: unknown;
  readonly code?: unknown;
  readonly message?: unknown;
  readonly rejectedItems?: unknown;
}

/** A token of the authorization API and when it is to be renewed, epoch milliseconds. */
interface CachedToken {
  readonly value: string;
  readonly renewAt: number;
}

/** The scope of the token: sending SMS only. */
const SCOPE = 'sms:send';

/** How long before its end a token is renewed: 5 minutes. */
const RENEW_BEFORE_MS = 5 * 60 * 1000;

/** The longest validity: Netgsm cuts a window between `startAt` and `stopAt` to 21 hours. */
const MAX_VALIDITY_MS = 21 * 60 * 60 * 1000;

/** How far ahead `startAt` may be: 18 months. */
const MAX_SCHEDULE_MONTHS = 18;

/** The longest `referenceId`; a longer reference is dropped. */
const MAX_REFERENCE = 50;

/** The most recipients of one call with a template: Netgsm takes 1 to 20 entries. */
const MAX_TEMPLATE_RECIPIENTS = 20;

/** The id of a Netgsm template: a number. */
const TEMPLATE_ID = /^[1-9]\d{0,15}$/;

/** A Turkish number in E.164, its national part captured. */
const TURKISH = /^\+90(\d{10})$/;

/** The reasons of a refused record that are about the number. */
const NUMBER_REASONS = new Set(['INVALID_RECIPIENT', 'NO_INTERNATIONAL_PERMISSION']);

/** The message of a 429 for an account whose sending is suspended. */
const SUSPENDED = 'sending is suspended for this account';

/** Netgsm's error codes (`code` of its answer) that say more than the status. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  // POST /sms/v3/send
  UNAUTHENTICATED: SmsAuthenticationError, // no token, or an invalid or expired one
  FORBIDDEN: SmsAuthenticationError, // the account or sub-user may not send SMS
  REJECTED_HEADER: SmsAuthenticationError, // the sender is not registered to the account
  REJECTED_IYS: SmsAuthenticationError, // no İYS brand code, or the account is not in İYS mode
  RATE_LIMITED: SmsQuotaError, // 50,000 requests a minute
  INVALID_REQUEST: SmsRejectedError, // a field failed validation
  INVALID_SEND_WINDOW: SmsRejectedError, // startAt more than 18 months ahead
  SERVICE_UNAVAILABLE: SmsUnavailableError,
  INTERNAL_ERROR: SmsProviderError,
  // POST /auth/v3/token
  invalid_credentials: SmsAuthenticationError,
  login_not_permitted: SmsAuthenticationError,
  api_access_denied: SmsAuthenticationError,
  ip_not_allowed: SmsAuthenticationError,
  country_not_allowed: SmsAuthenticationError,
  account_inactive: SmsAuthenticationError,
  service_not_activated: SmsAuthenticationError,
  sub_user_not_permitted: SmsAuthenticationError,
  validation_failed: SmsAuthenticationError, // a missing or wrong user name or password
  rate_limited: SmsQuotaError, // 30 logins a minute per IP
  too_many_failed_attempts: SmsQuotaError, // 5 failed logins a minute
  service_misconfigured: SmsUnavailableError,
  service_unavailable: SmsUnavailableError,
};

/** The wall clock of Istanbul with its offset, for `startAt` and `stopAt`. */
const ISTANBUL = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
});

/**
 * Netgsm over its SMS API v3 (`POST /sms/v3/send`), through `HttpClient` of `@leyyo/http`: a
 * Bearer token of its authorization API (`POST /auth/v3/token` with the user name and password),
 * renewed 5 minutes before it ends. `SmsNetgsm.configure(SMS_NETGSM_CONFIG)` reads `SMS_NETGSM_*`,
 * `.configure({ username, password })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * A message goes as one job (`jobId`) of one record per recipient; Netgsm answers the records it
 * refused (`rejectedItems`), which are refused results. A template goes to
 * `POST /sms/v3/send/template` (sms-13); tags are dropped.
 * Opening makes no call: the first send logs in.
 */
export class SmsNetgsm extends SmsBase<HttpClient, SmsNetgsmOptions> {
  /** The provider sends Turkish letters with the Turkish single shift table (sms-11). */
  override readonly shiftTable = 'turkish' as const;
  /** The setup of a Netgsm connection; `main` without a name. */
  static create(name?: string): SmsNetgsmSetup {
    return new SmsNetgsmSetup(
      name,
      (settings, n, _library, hooks) => new SmsNetgsm(n, settings, hooks),
      SmsNetgsmConfig,
    );
  }

  /** The token of the authorization API, while it is valid. */
  private _token: CachedToken | undefined;
  /** The login on its way: concurrent sends share it. */
  private _login: Promise<string> | undefined;

  protected constructor(
    name: string,
    settings: SmsSettings<SmsNetgsmOptions, SmsNetgsmOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('netgsm', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsNetgsmOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.netgsm.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, password, baseUrl, callTimeoutMs } = this.resolved();
    if (username.trim() === '' || password === '') {
      throw new DeveloperError(
        'leyyo.sms.netgsm.missing-credentials',
        'A Netgsm connection needs a user name and its password',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Netgsm gives a token for the user name (the subscriber number or an API sub-user) and its password.',
          fix: 'Give SMS_NETGSM_USERNAME and SMS_NETGSM_PASSWORD.',
        },
      );
    }
    this._token = undefined;
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'netgsm',
        baseUrl: baseUrl ?? SMS_NETGSM_BASE_URL,
        // A third party: no correlation id, no baggage; only its own token.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        // The token of the last login; the login itself sends none.
        tokenProvider: () => Promise.resolve(this._token?.value),
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own; the token is forgotten.
    this._token = undefined;
    return Promise.resolve();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const sender = this._check(wire);
    await this._tokenOf(native, signal);
    try {
      const { body } = await native.post<NetgsmAnswer | undefined>(
        wire.template === undefined ? 'sms/v3/send' : 'sms/v3/send/template',
        this._bodyOf(wire, sender),
        { signal, retry: false },
      );
      return this._deliveryOf(wire, body);
    } catch (e) {
      if (e instanceof BaseError && e.params['status'] === 401) {
        // The token ended early or was revoked: the next send logs in again.
        this._token = undefined;
      }
      throw e;
    }
  }

  protected errorClassOf(e: unknown): SmsErrorClass | undefined {
    // The signal of the send ran out, or the client's own limit.
    if (e instanceof HttpClientTimeoutError || e instanceof HttpClientCanceledError) {
      return SmsTimeoutError;
    }
    if (e instanceof HttpClientNetworkError) {
      return SmsUnavailableError;
    }
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const answer = e.sensitive['body'];
    const byCode = this._classOfAnswer(answer);
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The class of an error answer of Netgsm by its `code`; `undefined` for an unknown one. */
  private _classOfAnswer(answer: unknown): SmsErrorClass | undefined {
    if (typeof answer !== 'object' || answer === null) {
      return undefined;
    }
    const { code, message, rejectedItems } = answer as NetgsmAnswer;
    if (code === 'NO_DELIVERABLE_MESSAGES') {
      // Every record refused: about the numbers only, or about the message.
      const reasons = Array.isArray(rejectedItems)
        ? rejectedItems.map((r: NetgsmRejected) => r.reason)
        : [];
      const isNumbers =
        reasons.length > 0 && reasons.every((r) => typeof r === 'string' && NUMBER_REASONS.has(r));
      return isNumbers ? SmsInvalidNumberError : SmsRejectedError;
    }
    if (code === 'RATE_LIMITED' && message === SUSPENDED) {
      return SmsAuthenticationError;
    }
    return typeof code === 'string' ? CODES[code] : undefined;
  }

  /**
   * The token of the authorization API: the cached one while it is valid, else a new one; one
   * login for concurrent sends.
   */
  private async _tokenOf(native: HttpClient, signal: AbortSignal): Promise<string> {
    const cached = this._token;
    if (cached !== undefined && Date.now() < cached.renewAt) {
      return cached.value;
    }
    const login = (this._login ??= this._loginOf(native, signal));
    try {
      return await login;
    } finally {
      if (this._login === login) {
        this._login = undefined;
      }
    }
  }

  /**
   * Logs in with the user name and password and keeps the token.
   * @throws {SmsProviderError} for an answer without a token.
   */
  private async _loginOf(native: HttpClient, signal: AbortSignal): Promise<string> {
    const { username, password } = this.resolved();
    const { body } = await native.post<NetgsmToken | undefined>(
      'auth/v3/token',
      { username, password, scope: SCOPE },
      { signal, retry: false, shouldSendToken: false },
    );
    const value = body?.access_token;
    if (typeof value !== 'string' || value === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const seconds = Number(body?.expires_in);
    const lifeMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
    this._token = { value, renewAt: Date.now() + Math.max(lifeMs - RENEW_BEFORE_MS, 0) };
    return value;
  }

  /**
   * What the API cannot take, refused before the call; answers the `sender`.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): string {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined && !TEMPLATE_ID.test(wire.template.id)) {
      refuse('template');
    }
    const most = wire.template === undefined ? SMS_NETGSM_MAX_RECIPIENTS : MAX_TEMPLATE_RECIPIENTS;
    if (wire.to.length > most) {
      refuse('to');
    }
    if (wire.validityMs !== undefined && wire.validityMs > MAX_VALIDITY_MS) {
      refuse('validity');
    }
    if (wire.sendAt !== undefined) {
      const latest = new Date();
      latest.setMonth(latest.getMonth() + MAX_SCHEDULE_MONTHS);
      if (wire.sendAt.getTime() > latest.getTime()) {
        refuse('send-at');
      }
    }
    return this._senderOf(wire) ?? refuse('from');
  }

  /**
   * The `sender`: an alphanumeric header as it is, or the subscriber number without `+90`;
   * `undefined` when there is none or it is of another kind.
   */
  private _senderOf(wire: WireSms): string | undefined {
    const { from } = wire;
    if (from?.kind === 'alphanumeric') {
      return from.value;
    }
    return from?.kind === 'phone' ? TURKISH.exec(from.value)?.[1] : undefined;
  }

  /**
   * The body of `POST /sms/v3/send`, or of `POST /sms/v3/send/template` for a template: one entry
   * per recipient with the template's id as a number and its values as `params`; the text is
   * Netgsm's, so the encoding is sent only when the options force one.
   */
  private _bodyOf(wire: WireSms, sender: string): Record<string, unknown> {
    const { iysFilter, partnerCode, appName, encoding } = this.resolved();
    const text = wire.text ?? '';
    const { reference, sendAt, validityMs, template } = wire;
    const start = sendAt ?? new Date();
    return {
      sender,
      ...(template === undefined
        ? {
            messages: wire.to.map((recipient) => ({ text, recipient })),
            encoding: this._encodingOf(text),
          }
        : {
            templates: wire.to.map((recipient) => ({
              templateId: Number(template.id),
              recipient,
              ...(template.data === undefined ? {} : { params: template.data }),
            })),
            ...(encoding === undefined ? {} : { encoding }),
          }),
      ...(iysFilter === undefined ? {} : { iysFilter }),
      ...(sendAt === undefined ? {} : { startAt: this._istanbul(sendAt) }),
      ...(validityMs === undefined
        ? {}
        : { stopAt: this._istanbul(new Date(start.getTime() + validityMs)) }),
      ...(partnerCode === undefined ? {} : { partnerCode }),
      ...(reference === undefined || reference.length > MAX_REFERENCE
        ? {}
        : { referenceId: reference }),
      ...(appName === undefined ? {} : { appName }),
    };
  }

  /**
   * The character set of a text: the options', else `DEFAULT` for GSM-7, `TURKISH` when only the
   * Turkish letters are outside GSM-7, `UNICODE` otherwise.
   */
  private _encodingOf(text: string): SmsNetgsmEncoding {
    const forced = this.resolved().encoding;
    if (forced !== undefined) {
      return forced;
    }
    if (smsSegmentTool.of(text).encoding === 'gsm-7') {
      return 'DEFAULT';
    }
    return smsSegmentTool.of(text, { shift: 'turkish' }).encoding === 'gsm-7'
      ? 'TURKISH'
      : 'UNICODE';
  }

  /** A time as Netgsm takes it: the wall clock of Istanbul with its offset (`+03:00`). */
  private _istanbul(date: Date): string {
    const parts: Record<string, string> = {};
    for (const part of ISTANBUL.formatToParts(date)) {
      parts[part.type] = part.value;
    }
    const zone = parts['timeZoneName'] ?? 'GMT';
    const offset = zone === 'GMT' ? '+00:00' : zone.slice(3);
    const day = `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}`;
    const time = `${parts['hour'] ?? ''}:${parts['minute'] ?? ''}:${parts['second'] ?? ''}`;
    return `${day}T${time}${offset}`;
  }

  /**
   * The results from the answer: the records of `rejectedItems` (by `index`) are refused with their
   * `reason`, the others accepted; the `jobId` is the id of the sending.
   * @throws {SmsProviderError} for an answer without a `jobId`.
   */
  private _deliveryOf(wire: WireSms, body: NetgsmAnswer | undefined): SmsDelivery {
    const jobId = body?.jobId;
    if (typeof jobId !== 'string' || jobId === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const reasons = new Map<number, string>();
    const rejected: unknown = body?.rejectedItems;
    for (const item of Array.isArray(rejected) ? (rejected as NetgsmRejected[]) : []) {
      if (typeof item.index === 'number') {
        reasons.set(item.index, typeof item.reason === 'string' ? item.reason : 'REJECTED');
      }
    }
    const results = wire.to.map((to, index): SmsRecipientResult => {
      const reason = reasons.get(index);
      return reason === undefined ? { to, isAccepted: true } : { to, isAccepted: false, reason };
    });
    return { batchId: jobId, results };
  }
}
