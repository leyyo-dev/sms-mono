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
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsSettings,
  type SmsTransport,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_KWTSMS_BASE_URL,
  SmsKwtsmsConfig,
  type SmsKwtsmsOptions,
} from './config/kwtsms.config.ts';

/** The setup of `SmsKwtsms`: `.configure(...)`, `.attach()`. */
export class SmsKwtsmsSetup extends SmsSetup<SmsKwtsms, SmsKwtsmsOptions> {}

/** The most recipients of one call (error ERR007 above it). */
export const SMS_KWTSMS_MAX_RECIPIENTS = 200;

/** The most parts of a text (error ERR012 above them). */
export const SMS_KWTSMS_MAX_SEGMENTS = 7;

/** The longest `mobile`, the numbers joined with commas. */
const MAX_MOBILE_LENGTH = 2500;

/** An emoji: kwtSMS refuses it (ERR036) or leaves the message in its queue without an error. */
const EMOJI = /\p{Emoji_Presentation}|[\u{1F000}-\u{1FAFF}]|\u{FE0F}|\u{20E3}/u;

/** The classes of kwtSMS's error codes (`code`) of the calls the driver makes. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  ERR001: SmsAuthenticationError, // the API is off on this account
  ERR002: SmsRejectedError, // a required parameter is missing
  ERR003: SmsAuthenticationError, // wrong username or password
  ERR004: SmsAuthenticationError, // the account has no API access
  ERR006: SmsInvalidNumberError, // no valid numbers submitted
  ERR007: SmsRejectedError, // more than 200 numbers
  ERR008: SmsRejectedError, // the sender id is banned
  ERR009: SmsRejectedError, // the message is empty
  ERR010: SmsQuotaError, // the balance is zero
  ERR011: SmsQuotaError, // not enough balance
  ERR012: SmsRejectedError, // more than 7 parts
  ERR013: SmsQuotaError, // more than 1000 messages wait in the queue
  ERR024: SmsAuthenticationError, // the IP address is not in the allowed list
  ERR025: SmsInvalidNumberError, // no valid numbers found
  ERR026: SmsRejectedError, // no route: the country is not activated
  ERR027: SmsRejectedError, // HTML tags
  ERR028: SmsQuotaError, // sent to the same number too soon; the whole call is refused
  ERR031: SmsRejectedError, // bad language
  ERR032: SmsRejectedError, // spam
  ERR035: SmsQuotaError, // the daily limit of international messages
  ERR036: SmsRejectedError, // emoji
  ERR037: SmsAuthenticationError, // HTTPS required
};

/** The reason of a number `validate` calls wrong (`ER`), the code `send` gives it. */
const INVALID_NUMBER = 'kwtsms-ERR025';

/** The reason of a number `validate` has no route for (`NR`), the code `send` gives it. */
const NO_ROUTE = 'kwtsms-ERR026';

/** The reason of an answer that does not say what became of the recipients. */
const NOT_ANSWERED = 'not-answered';

/** An answer of the API: `result` is `OK`, or `ERROR` with a `code`. */
type KwtsmsAnswer = Readonly<Record<string, unknown>>;

/**
 * kwtSMS (Kuwait) over its JSON API (`POST /API/send/`), through `HttpClient` of `@leyyo/http`,
 * without an SDK: the API username and password in the body of every call.
 * `SmsKwtsms.configure(SMS_KWTSMS_CONFIG)` reads `SMS_KWTSMS_*`,
 * `.configure({ username, password, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * One call goes to at most 200 recipients and answers one `msg-id` and how many numbers it took,
 * never which. So a message to several recipients asks `POST /API/validate/` first and leaves out
 * the numbers it refuses. A sender id is required; templates, send times and validities are
 * refused, references and tags dropped. Opening makes no call; `ping` reads the balance. kwtSMS
 * posts no delivery reports.
 */
export class SmsKwtsms extends SmsBase<HttpClient, SmsKwtsmsOptions> {
  /** The setup of a kwtSMS connection; `main` without a name. */
  static create(name?: string): SmsKwtsmsSetup {
    return new SmsKwtsmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsKwtsms(n, settings, hooks),
      SmsKwtsmsConfig,
    );
  }

  /** `-`: the sender id kwtSMS gives every account is `KWT-SMS`. */
  override readonly senderChars: readonly string[] = ['-'];

  protected constructor(
    name: string,
    settings: SmsSettings<SmsKwtsmsOptions, SmsKwtsmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('kwtsms', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsKwtsmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.kwtsms.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, password, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || username.trim() === '' || !password || password.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.kwtsms.missing-credentials',
        'A kwtSMS connection needs the API username and the API password of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'kwtSMS takes its API username and API password in the body of every call; they are on the API information page of the account and are not its login or its mobile number.',
          fix: 'Give SMS_KWTSMS_USERNAME and SMS_KWTSMS_PASSWORD.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'kwtsms',
        baseUrl: baseUrl ?? SMS_KWTSMS_BASE_URL,
        // A third party: no correlation id, no baggage; the credentials go in the body.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: false,
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Reads the balance of the account (`balance/`), which proves the credentials; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await this._post(native, 'balance', {}, signal);
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    // One recipient gets its own code from `send`; several would share one answer.
    const refused =
      wire.to.length === 1
        ? new Map<string, string>()
        : await this.preparing(() => this._refusedOf(native, wire, signal));
    const to = wire.to.filter((i) => !refused.has(i));
    if (to.length === 0) {
      throw this._errorOf(SmsRejectedError, 'send', refused.values().next().value);
    }
    const answer = await this._post(
      native,
      'send',
      { sender: wire.from?.value ?? '', mobile: this._mobileOf(to), message: wire.text ?? '' },
      signal,
    );
    const batchId = this._textOf(answer['msg-id']);
    const count = this._textOf(answer['numbers']) ?? (to.length === 1 ? '1' : undefined);
    if (batchId === undefined || count !== String(to.length)) {
      // It took fewer numbers than it got, or gives no id: nobody knows whose message went.
      throw this._errorOf(SmsProviderError, 'send', NOT_ANSWERED, answer);
    }
    return {
      batchId,
      results: wire.to.map((i) => {
        const reason = refused.get(i);
        return reason === undefined
          ? { to: i, isAccepted: true }
          : { to: i, isAccepted: false, reason };
      }),
    };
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
    const byCode = CODES[this._codeOf(e.sensitive['body']) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** kwtSMS's code of an error, `kwtsms-<code>`, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined ? undefined : `kwtsms-${code}`;
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The API has no templates.
      refuse('template');
    }
    if (wire.from?.kind !== 'alphanumeric') {
      // `sender` is required, and a number cannot be a sender id.
      refuse('from');
    }
    if (
      wire.to.length > SMS_KWTSMS_MAX_RECIPIENTS ||
      this._mobileOf(wire.to).length > MAX_MOBILE_LENGTH
    ) {
      refuse('to');
    }
    if ((wire.counted?.segments ?? 0) > SMS_KWTSMS_MAX_SEGMENTS || EMOJI.test(wire.text ?? '')) {
      refuse('text');
    }
    if (wire.sendAt !== undefined) {
      // The API sends at once; only the web site schedules.
      refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      refuse('validity');
    }
  }

  /**
   * The recipients `validate/` refuses, with the reason of each: `ER` (a wrong number) and `NR` (no
   * route, a country that is not activated). One it leaves out is not refused.
   * @throws {SmsProviderError} for an answer without its lists.
   */
  private async _refusedOf(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, string>> {
    const answer = await this._post(
      native,
      'validate',
      { mobile: this._mobileOf(wire.to) },
      signal,
    );
    const lists = answer['mobile'];
    if (typeof lists !== 'object' || lists === null) {
      throw this._errorOf(SmsProviderError, 'send', NOT_ANSWERED, answer);
    }
    const { ER, NR } = lists as KwtsmsAnswer;
    const wrong = this._numbersOf(ER);
    const unrouted = this._numbersOf(NR);
    const refused = new Map<string, string>();
    for (const to of wire.to) {
      if (wrong.has(to.slice(1))) {
        refused.set(to, INVALID_NUMBER);
      } else if (unrouted.has(to.slice(1))) {
        refused.set(to, NO_ROUTE);
      }
    }
    return refused;
  }

  /** The numbers of a list of `validate/`, digits only. */
  private _numbersOf(list: unknown): ReadonlySet<string> {
    return new Set(
      (Array.isArray(list) ? list : []).map((i) =>
        (this._textOf(i) ?? '').replace(/\D/g, '').replace(/^00/, ''),
      ),
    );
  }

  /** The numbers as `mobile` takes them: E.164 without `+`, joined with commas. */
  private _mobileOf(to: readonly string[]): string {
    return to.map((i) => i.slice(1)).join(',');
  }

  /**
   * Posts a call with the credentials in its JSON body; answers a successful answer.
   * @throws {SmsAuthenticationError} and the other classes of the `code` of an error (also in a
   * `200`); {SmsProviderError} for a code the docs do not list, and for an answer that is not `OK`.
   */
  private async _post(
    native: HttpClient,
    call: 'send' | 'validate' | 'balance',
    fields: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<KwtsmsAnswer> {
    const { username, password } = this.resolved();
    const { body } = await native.post(
      `API/${call}/`,
      { username, password, ...fields },
      { headers: { Accept: 'application/json' }, signal, retry: false },
    );
    const answer = this._parsedOf(body);
    const code = this._codeOf(answer);
    if (code !== undefined || answer?.['result'] !== 'OK') {
      const op = call === 'balance' ? 'ping' : 'send';
      const reason = code === undefined ? NOT_ANSWERED : `kwtsms-${code}`;
      throw this._errorOf(CODES[code ?? ''] ?? SmsProviderError, op, reason, answer);
    }
    return answer;
  }

  /** An error of the driver's own, with its reason and the answer in its sensitive params. */
  private _errorOf(
    cls: SmsErrorClass,
    op: string,
    reason: string | undefined,
    answer?: KwtsmsAnswer,
  ): BaseError {
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(reason === undefined ? {} : { reason }),
      ...(answer === undefined ? {} : { $sensitive: { body: answer } }),
    });
  }

  /** The `code` of an error answer (`ERR003`). */
  private _codeOf(body: unknown): string | undefined {
    const code = this._textOf(this._parsedOf(body)?.['code']);
    // A code only, never another text of the answer.
    return code !== undefined && /^ERR\d+$/.test(code) ? code : undefined;
  }

  /** A body as an object: one of another content type comes as text. */
  private _parsedOf(body: unknown): KwtsmsAnswer | undefined {
    let value = body;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null ? (value as KwtsmsAnswer) : undefined;
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text !== '' ? text : undefined;
  }
}
