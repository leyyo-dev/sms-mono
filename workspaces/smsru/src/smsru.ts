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
  type SmsRecipientResult,
  type SmsReport,
  type SmsReportStatus,
  type SmsSettings,
  type SmsTransport,
  type WireReport,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { SMS_SMSRU_BASE_URL, SmsSmsruConfig, type SmsSmsruOptions } from './config/smsru.config.ts';

/** The setup of `SmsSmsru`: `.configure(...)`, `.attach()`. */
export class SmsSmsruSetup extends SmsSetup<SmsSmsru, SmsSmsruOptions> {}

/** The most recipients of one request: `to` takes up to 100 numbers. */
export const SMS_SMSRU_MAX_RECIPIENTS = 100;

/** The statuses of a message (`status_code` of `sms/status` and of the callback). */
const SMSRU_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  '-1': 'unknown', // the message was not found
  '100': 'queued', // in SMS.ru's queue
  '101': 'sent', // being passed to the operator
  '102': 'sent', // sent, on its way
  '103': 'delivered',
  '104': 'expired', // its lifetime ran out
  '105': 'failed', // deleted by the operator
  '106': 'failed', // a failure of the handset
  '107': 'failed', // an unknown reason
  '108': 'rejected',
  '110': 'delivered', // read (Viber)
  '150': 'rejected', // no route to the number
};

/** The statuses of a report that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/** The `status_code` of a request or a message that went through. */
const DONE = 100;

/** The code of a recipient missing from the answer: a wrong number or no route to it. */
const NO_ROUTE = '202';

/** A minute, the unit of `ttl`. */
const MINUTE_MS = 60_000;

/** The longest `ttl`: 1440 minutes. */
const MAX_VALIDITY_MS = 1440 * MINUTE_MS;

/** How far ahead `time` may be: 2 months, taken as 60 days. */
const MAX_SCHEDULE_MS = 60 * 24 * 60 * 60 * 1000;

/** The most parts of a text (error 205 above 8). */
const MAX_PARTS = 8;

/** The kind of a callback entry that reports the status of a message. */
const SMS_STATUS = 'sms_status';

/** A field of the callback's form: `data[]` or `data[0]`, `data[1]`, ... */
const DATA_FIELD = /^data\[\d*\]$/;

/** SMS.ru's codes (`status_code` of the answer or of a recipient). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '200': SmsAuthenticationError, // a wrong api_id
  '201': SmsQuotaError, // not enough funds
  '202': SmsInvalidNumberError, // a wrong number, or no route to it
  '203': SmsRejectedError, // no text
  '204': SmsAuthenticationError, // the operator is not enabled for the sender
  '205': SmsRejectedError, // longer than 8 parts
  '206': SmsQuotaError, // the daily limit
  '207': SmsRejectedError, // no route to the number
  '208': SmsRejectedError, // a wrong `time`
  '209': SmsRejectedError, // on the account's stop list
  '210': SmsRejectedError, // GET where POST is needed
  '211': SmsRejectedError, // no such method
  '212': SmsRejectedError, // the text is not UTF-8
  '213': SmsRejectedError, // too many recipients
  '214': SmsRejectedError, // a foreign number with "Russian numbers only"
  '215': SmsRejectedError, // on SMS.ru's stop list (a spam complaint)
  '216': SmsRejectedError, // a forbidden word
  '217': SmsRejectedError, // a loan advertisement without the risk phrase
  '218': SmsRejectedError, // an expired or foreign sms.ru short link
  '220': SmsUnavailableError, // the service is unavailable for a while
  '221': SmsAuthenticationError, // an alphanumeric sender of the account is needed
  '222': SmsRejectedError, // matches no approved template of the operator
  '230': SmsQuotaError, // the daily limit of a number
  '231': SmsQuotaError, // the same text to a number, per minute
  '232': SmsQuotaError, // the same text to a number, per day
  '233': SmsQuotaError, // repeated codes to a number (fraud protection)
  '300': SmsAuthenticationError, // a wrong token
  '301': SmsAuthenticationError, // a wrong api_id, or login and password
  '302': SmsAuthenticationError, // the account is not confirmed
  '500': SmsProviderError, // an error of the server
  '501': SmsQuotaError, // limits of the `ip` protection (501-506)
  '502': SmsQuotaError,
  '503': SmsQuotaError,
  '504': SmsQuotaError,
  '505': SmsQuotaError,
  '506': SmsQuotaError,
  '507': SmsRejectedError, // a wrong `ip`
  '508': SmsQuotaError, // the limit of call requests
  '509': SmsQuotaError, // too many codes in a short time
  '550': SmsRejectedError, // the country is blocked
};

/** One recipient of SMS.ru's answer. */
interface SmsruEntry {
  readonly status?: unknown;
  readonly status_code?: unknown;
  readonly sms_id?: unknown;
}

/** Decodes an answer that came as bytes (a content type that is no text). */
const DECODER = new TextDecoder();

/**
 * SMS.ru over its HTTP API (`POST /sms/send`, `json=1`), through `HttpClient` of `@leyyo/http`:
 * a form body to every recipient at once, the `api_id` of the account in that body, never in the
 * address. `SmsSmsru.configure(SMS_SMSRU_CONFIG)` reads `SMS_SMSRU_*`, `.configure({ apiId })`
 * takes the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * SMS.ru answers a result per recipient, with its `sms_id` or its error code. Templates are
 * refused, a reference and tags dropped. Opening makes no call; `ping` checks the `api_id`
 * (`POST /auth/check`).
 */
export class SmsSmsru extends SmsBase<HttpClient, SmsSmsruOptions> {
  /** The setup of an SMS.ru connection; `main` without a name. */
  static create(name?: string): SmsSmsruSetup {
    return new SmsSmsruSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsru(n, settings, hooks),
      SmsSmsruConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmsruOptions, SmsSmsruOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsru', name, settings, undefined, hooks);
  }

  /**
   * A callback of SMS.ru (a `POST` form whose `data[]` fields each hold one event as lines:
   * `sms_status`, the `sms_id`, the status code and, when given, a UNIX time), checked by the
   * secret of its address (`reportSecret`, the query parameter `secret`), since SMS.ru signs no
   * callback. Events of another kind are skipped.
   * @see https://sms.ru/api/callback_add
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const entries: string[] = [];
    for (const [key, value] of new URLSearchParams(wire.body)) {
      if (DATA_FIELD.test(key)) {
        entries.push(value);
      }
    }
    return entries.flatMap((entry): SmsReport[] => {
      const [kind, id, code, time] = entry.split(/\r?\n/).map((line) => line.trim());
      if (kind !== SMS_STATUS || id === undefined || id === '' || code === undefined) {
        return [];
      }
      const status = SMSRU_STATUSES[code] ?? 'unknown';
      const at = Number(time);
      return [
        {
          messageId: id,
          status,
          providerStatus: code,
          ...(ON_THE_WAY.includes(status) || code === '' ? {} : { reason: code }),
          ...(time !== undefined && /^\d+$/.test(time) && at > 0
            ? { at: new Date(at * 1000).toISOString() }
            : {}),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmsruOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsru.missing-api-id`.
   */
  protected open(): Promise<HttpClient> {
    const { apiId, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiId || apiId.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smsru.missing-api-id',
        'An SMS.ru connection needs the api_id of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMS.ru takes the api_id of the account, shown on the main page of its personal account, in the body of every call.',
          fix: 'Give SMS_SMSRU_API_ID.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsru',
        baseUrl: baseUrl ?? SMS_SMSRU_BASE_URL,
        // A third party: no correlation id, no baggage; the api_id goes in the body.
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

  /** Checks the `api_id` (`POST /auth/check`), which sends nothing and costs nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.post('auth/check', this._formOf({}), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
      retry: false,
    });
    const answer = this._jsonOf(body);
    if (answer?.['status'] !== 'OK') {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post('sms/send', this._sendFormOf(wire), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
      retry: false,
    });
    const answer = this._jsonOf(body);
    if (answer?.['status'] !== 'OK') {
      throw this._failureOf(answer, 'send');
    }
    const sms = answer['sms'];
    if (typeof sms !== 'object' || sms === null || Array.isArray(sms)) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const entries = sms as Readonly<Record<string, SmsruEntry | undefined>>;
    const results = wire.to.map((to) => this._resultOf(to, entries[this._numberOf(to)]));
    if (results.every((r) => !r.isAccepted)) {
      // Every recipient refused: the class of the first one's code.
      const reason = results[0]?.reason;
      const cls = (reason === undefined ? undefined : CODES[reason]) ?? SmsRejectedError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason });
    }
    return { results };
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
    const code = this._codeOf(this._jsonOf(e.sensitive['body']));
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const code = this._codeOf(this._jsonOf(e.sensitive['body']));
    return code === undefined || CODES[code] === undefined ? undefined : code;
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
      // SMS.ru matches templates by the text; the API takes no template id.
      refuse('template');
    }
    if ((wire.counted?.segments ?? 0) > MAX_PARTS) {
      refuse('text');
    }
    if (wire.to.length > SMS_SMSRU_MAX_RECIPIENTS) {
      refuse('to');
    }
    const { validityMs, sendAt } = wire;
    if (validityMs !== undefined && (validityMs < MINUTE_MS || validityMs > MAX_VALIDITY_MS)) {
      refuse('validity');
    }
    if (sendAt !== undefined && sendAt.getTime() - Date.now() > MAX_SCHEDULE_MS) {
      refuse('send-at');
    }
  }

  /** The form of `POST /sms/send`: one text to every recipient, and the given fields. */
  private _sendFormOf(wire: WireSms): string {
    const { from, sendAt, validityMs } = wire;
    return this._formOf({
      to: wire.to.map((to) => this._numberOf(to)).join(','),
      msg: wire.text,
      from: from === undefined ? undefined : this._numberOf(from.value),
      time: sendAt === undefined ? undefined : String(Math.floor(sendAt.getTime() / 1000)),
      ttl: validityMs === undefined ? undefined : String(Math.ceil(validityMs / MINUTE_MS)),
    });
  }

  /** A form body with the `api_id`, `json=1` and the given fields. */
  private _formOf(fields: Readonly<Record<string, string | undefined>>): string {
    const form = new URLSearchParams({ api_id: this.resolved().apiId, json: '1' });
    for (const [name, value] of Object.entries(fields)) {
      if (value !== undefined) {
        form.append(name, value);
      }
    }
    return form.toString();
  }

  /**
   * The result of one recipient: refused when SMS.ru left it out (`202`) or answered an `ERROR`
   * (its `status_code` as `reason`), else its `sms_id`.
   */
  private _resultOf(to: string, entry: SmsruEntry | undefined): SmsRecipientResult {
    if (entry === undefined) {
      return { to, isAccepted: false, reason: NO_ROUTE };
    }
    if (entry.status !== 'OK') {
      return { to, isAccepted: false, reason: this._codeOf(entry) ?? NO_ROUTE };
    }
    const id = entry.sms_id;
    return {
      to,
      isAccepted: true,
      ...(typeof id === 'string' && id !== '' ? { messageId: id } : {}),
    };
  }

  /** The error of an answer whose `status` is not `OK`: its `status_code` first. */
  private _failureOf(answer: Readonly<Record<string, unknown>> | undefined, op: string): BaseError {
    const code = this._codeOf(answer);
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
    });
  }

  /** The `status_code` of an answer or a recipient, unless it says the call went through. */
  private _codeOf(value: object | undefined): string | undefined {
    const code = value === undefined ? undefined : (value as SmsruEntry).status_code;
    if (typeof code !== 'number' && (typeof code !== 'string' || code === '')) {
      return undefined;
    }
    return Number(code) === DONE ? undefined : String(code);
  }

  /** A JSON answer as an object, whatever its content type made of it; `undefined` for none. */
  private _jsonOf(body: unknown): Readonly<Record<string, unknown>> | undefined {
    let value: unknown = body;
    if (value instanceof Uint8Array) {
      value = DECODER.decode(value);
    }
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : undefined;
  }

  /** A number or a numeric sender as SMS.ru writes it: with its country code, without `+`. */
  private _numberOf(value: string): string {
    return value.startsWith('+') ? value.slice(1) : value;
  }
}
