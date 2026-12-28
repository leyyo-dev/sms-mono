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
import {
  SMS_EASYSENDSMS_BASE_URL,
  SmsEasysendsmsConfig,
  type SmsEasysendsmsOptions,
} from './config/easysendsms.config.ts';

/** The setup of `SmsEasysendsms`: `.configure(...)`, `.attach()`. */
export class SmsEasysendsmsSetup extends SmsSetup<SmsEasysendsms, SmsEasysendsmsOptions> {}

/** The most parts of a text; EasySendSMS answers an error above them. */
export const SMS_EASYSENDSMS_MAX_SEGMENTS = 5;

/** The classes of EasySendSMS's error codes (`error`, or `ERR: <code>` in `messageIds`). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '4001': SmsRejectedError, // a required parameter is missing
  '4002': SmsAuthenticationError, // no API key in the request
  '4003': SmsAuthenticationError, // the API key is not valid
  '4004': SmsAuthenticationError, // the IP address is not allowed
  '4005': SmsAuthenticationError, // the API key is inactive
  '4006': SmsAuthenticationError, // the account is inactive
  '4007': SmsAuthenticationError, // the demo account expired
  '4008': SmsProviderError, // internal error, not to be submitted again
  '4009': SmsUnavailableError, // service not available, not to be submitted again
  '4010': SmsRejectedError, // the type is not valid
  '4011': SmsRejectedError, // the message is not valid
  '4012': SmsInvalidNumberError, // the mobile number is not valid
  '4013': SmsRejectedError, // too many recipients
  '4014': SmsRejectedError, // the sender name is not valid
  '4015': SmsQuotaError, // not enough credits
  '4016': SmsRejectedError, // the country or network is not available
  '4017': SmsRejectedError, // the scheduled time is not valid or past
};

/** The status of an answer without a code that `classOfStatus` does not know: no credits left. */
const PAYMENT_REQUIRED = 402;

/** The status of a call over the rate limit. */
const TOO_MANY_REQUESTS = 429;

/** The statuses of EasySendSMS's delivery reports (`response`). */
const STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  DELIVRD: 'delivered',
  EXPIRED: 'expired',
  UNDELIV: 'failed',
};

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/**
 * EasySendSMS over its REST API (`POST /v1/rest/sms/send`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: a JSON body, the API key in the header `apikey`.
 * `SmsEasysendsms.configure(SMS_EASYSENDSMS_CONFIG)` reads `SMS_EASYSENDSMS_*`,
 * `.configure({ apiKey, from })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * The answer to several numbers names none of them and its order is not promised, so a message
 * goes as one call per recipient (`deliverEach`). A sender is required; templates and validities
 * are refused, references and tags dropped. Opening makes no call; `ping` reads the balance.
 */
export class SmsEasysendsms extends SmsBase<HttpClient, SmsEasysendsmsOptions> {
  /** The setup of an EasySendSMS connection; `main` without a name. */
  static create(name?: string): SmsEasysendsmsSetup {
    return new SmsEasysendsmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsEasysendsms(n, settings, hooks),
      SmsEasysendsmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsEasysendsmsOptions, SmsEasysendsmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('easysendsms', name, settings, undefined, hooks);
  }

  /**
   * A delivery report: the form body of a POST (`sms_id`, `msisdn`, `response`, `sent_date`,
   * `source`), checked by the secret of its address (`reportSecret`, the query parameter
   * `secret`), since EasySendSMS signs no report. The `messageId` is `sms_id`. `sent_date` has no
   * documented time zone, so it is left out. A call without a body (the `GET` and `HEAD` with
   * which EasySendSMS checks the address) answers no report.
   * @see https://www.easysendsms.com/dlr-api
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields = this.reportFormOf(wire);
    const messageId = fields['sms_id']?.trim() ?? '';
    if (messageId === '') {
      return [];
    }
    const providerStatus = fields['response']?.trim() ?? '';
    const status = STATUSES[providerStatus.toUpperCase()] ?? 'unknown';
    const number = (fields['msisdn'] ?? '').replace(/\D/g, '').replace(/^00/, '');
    return [
      {
        messageId,
        ...(number === '' ? {} : { to: `+${number}` }),
        status,
        providerStatus,
        ...(status === 'delivered' || providerStatus === '' ? {} : { reason: providerStatus }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsEasysendsmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.easysendsms.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.easysendsms.missing-credentials',
        'An EasySendSMS connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'EasySendSMS takes the API key of the account in the header apikey of every call; it is shown under "REST API" in the account settings of the dashboard.',
          fix: 'Give SMS_EASYSENDSMS_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'easysendsms',
        baseUrl: baseUrl ?? SMS_EASYSENDSMS_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ apikey: apiKey.trim() }),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /**
   * Reads the balance of the account (`GET /v1/rest/sms/balance`), which proves the API key; it
   * sends nothing. EasySendSMS takes 2 of these calls per minute: one over that limit (429) still
   * proves that the API answers, so it does not fail the ping.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    let answer: unknown;
    try {
      const { body } = await native.get('v1/rest/sms/balance', { signal, retry: false });
      answer = this._parsedOf(body);
    } catch (e) {
      if (e instanceof BaseError && e.params['status'] === TOO_MANY_REQUESTS) {
        return;
      }
      throw e;
    }
    if (typeof answer !== 'object' || answer === null || !('balance' in answer)) {
      throw this._failureOf(answer, 'ping', this._codeOf(answer));
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const { body } = await native.post('v1/rest/sms/send', this._bodyOf(wire, to), {
        signal: each,
        retry: false,
      });
      return { to, isAccepted: true, messageId: this._idOf(body) };
    });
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
    if (status === PAYMENT_REQUIRED) {
      return SmsQuotaError;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** EasySendSMS's code of an error, `easysendsms-<code>`, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined ? undefined : `easysendsms-${code}`;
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
    if (wire.from === undefined) {
      // `from` is required.
      refuse('from');
    }
    if ((wire.counted?.segments ?? 0) > SMS_EASYSENDSMS_MAX_SEGMENTS) {
      refuse('text');
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      refuse('validity');
    }
  }

  /**
   * The body of one recipient: `from` (a number with its `+`, which EasySendSMS shows), `to`
   * (E.164 without `+`), `text`, `type` (`1` for a UCS-2 text, else `0`) and `scheduled`.
   */
  private _bodyOf(wire: WireSms, to: string): Record<string, string> {
    const { from, sendAt } = wire;
    return {
      from: from?.value ?? '',
      to: to.slice(1),
      text: wire.text ?? '',
      type: wire.counted?.encoding === 'ucs-2' ? '1' : '0',
      ...(sendAt === undefined ? {} : { scheduled: this._scheduledOf(sendAt) }),
    };
  }

  /** A time as `scheduled` takes it: ISO 8601 in UTC, whole seconds, never before the time asked. */
  private _scheduledOf(sendAt: Date): string {
    const time = Math.ceil(sendAt.getTime() / 1000) * 1000;
    return new Date(time).toISOString().replace('.000Z', 'Z');
  }

  /**
   * The message id of the answer to one recipient (`OK: <id>` in `messageIds`).
   * @throws {SmsInvalidNumberError} and the other classes of its code (`error`, or `ERR: <code>`
   * in `messageIds`); {SmsProviderError} for a code the docs do not list, and for an answer that
   * does not say what became of the message.
   */
  private _idOf(body: unknown): string {
    const answer = this._parsedOf(body);
    const code = this._codeOf(answer);
    if (code !== undefined) {
      throw this._failureOf(answer, 'send', code);
    }
    const entries = this._entriesOf(answer);
    for (const entry of entries) {
      const id = /^OK:\s*(\S+)$/i.exec(entry)?.[1];
      if (id !== undefined) {
        return id;
      }
    }
    throw this._failureOf(answer, 'send', /^ERR:\s*(\d+)$/i.exec(entries[0] ?? '')?.[1]);
  }

  /** The texts of `messageIds`. */
  private _entriesOf(answer: unknown): readonly string[] {
    const list =
      typeof answer === 'object' && answer !== null && 'messageIds' in answer
        ? answer.messageIds
        : undefined;
    return (Array.isArray(list) ? list : [])
      .filter((i): i is string => typeof i === 'string')
      .map((i) => i.trim());
  }

  /** The error of an answer in a `200`: the class of its code, `SmsProviderError` without one. */
  private _failureOf(answer: unknown, op: string, code: string | undefined): BaseError {
    const cls = CODES[code ?? ''] ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      reason: code === undefined ? NOT_ANSWERED : `easysendsms-${code}`,
      $sensitive: { body: answer },
    });
  }

  /** The `error` of an answer (`4012`), as text. */
  private _codeOf(body: unknown): string | undefined {
    const answer = this._parsedOf(body);
    if (typeof answer !== 'object' || answer === null || !('error' in answer)) {
      return undefined;
    }
    const { error } = answer;
    const text = typeof error === 'number' ? String(error) : error;
    // A code only: a text could hold what the caller sent.
    return typeof text === 'string' && /^\d+$/.test(text) ? text : undefined;
  }

  /** A body as an object: one of another content type comes as text. */
  private _parsedOf(body: unknown): unknown {
    if (typeof body !== 'string') {
      return body;
    }
    try {
      return JSON.parse(body) as unknown;
    } catch {
      return undefined;
    }
  }
}
