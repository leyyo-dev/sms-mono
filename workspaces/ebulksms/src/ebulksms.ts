import { randomBytes } from 'node:crypto';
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
  smsSegmentTool,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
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
  SMS_EBULKSMS_BASE_URL,
  SmsEbulksmsConfig,
  type SmsEbulksmsOptions,
} from './config/ebulksms.config.ts';

/** The setup of `SmsEbulksms`: `.configure(...)`, `.attach()`. */
export class SmsEbulksmsSetup extends SmsSetup<SmsEbulksms, SmsEbulksmsOptions> {}

/** The most parts of one text: 4 (612 characters). */
const MAX_SEGMENTS = 4;

/** The most digits of a numeric sender. */
const MAX_SENDER_DIGITS = 14;

/** The status of a message EbulkSMS took. */
const SUCCESS = 'SUCCESS';

/** EbulkSMS's statuses of a call that failed (`response.status`). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  MISSING_USERNAME: SmsAuthenticationError,
  MISSING_APIKEY: SmsAuthenticationError,
  AUTH_FAILURE: SmsAuthenticationError,
  MISSING_RECIPIENT: SmsInvalidNumberError,
  INVALID_RECIPIENT: SmsInvalidNumberError,
  INVALID_JSON: SmsRejectedError,
  UNKNOWN_CONTENTTYPE: SmsRejectedError,
  MISSING_SENDER: SmsRejectedError,
  INVALID_SENDER: SmsRejectedError,
  MISSING_MESSAGE: SmsRejectedError,
  INVALID_MESSAGE: SmsRejectedError,
  INSUFFICIENT_CREDIT: SmsQuotaError,
  UNKNOWN_ERROR: SmsProviderError,
};

/** The form of a status, so no other text of an answer gets into a `reason`. */
const CODE = /^[A-Z]+(?:_[A-Z]+)*$/;

/** The reason of a send whose answer does not say what became of the message. */
const NOT_ANSWERED = 'not-answered';

/** The reason of a message EbulkSMS took for no valid number (`totalsent: 0`). */
const NO_VALID_RECIPIENT = 'no-valid-recipient';

/**
 * EbulkSMS (Nigeria) over its JSON API (`POST /sendsms.json`), through `HttpClient` of
 * `@leyyo/http`, without an SDK. `SmsEbulksms.configure(SMS_EBULKSMS_CONFIG)` reads
 * `SMS_EBULKSMS_*`, `.configure({ username, apiKey, from })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * A call for several numbers only counts the valid ones, so every recipient has a call, and an id
 * of the driver, of its own. Templates, send times and validities are refused, references and tags
 * dropped. EbulkSMS gives its balance and its delivery reports only to a call with the API key in
 * the address, so `ping` makes no call and there are no reports.
 */
export class SmsEbulksms extends SmsBase<HttpClient, SmsEbulksmsOptions> {
  /** The setup of an EbulkSMS connection; `main` without a name. */
  static create(name?: string): SmsEbulksmsSetup {
    return new SmsEbulksmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsEbulksms(n, settings, hooks),
      SmsEbulksmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsEbulksmsOptions, SmsEbulksmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('ebulksms', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsEbulksmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.ebulksms.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || username.trim() === '' || !apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.ebulksms.missing-credentials',
        'An EbulkSMS connection needs the username and the API key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'EbulkSMS takes the username (the e-mail address of the account) and its API key in the body of every message; the key is made in the account.',
          fix: 'Give SMS_EBULKSMS_USERNAME and SMS_EBULKSMS_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'ebulksms',
        baseUrl: baseUrl ?? SMS_EBULKSMS_BASE_URL,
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

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const message = this._messageOf(wire);
    const { username, apiKey, dndSender } = this.resolved();
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const messageId = randomBytes(15).toString('hex');
      const { body } = await native.post(
        'sendsms.json',
        {
          SMS: {
            auth: { username: username.trim(), apikey: apiKey.trim() },
            message,
            // `msidn` is EbulkSMS's own spelling.
            recipients: { gsm: [{ msidn: to.slice(1), msgid: messageId }] },
            dndsender: dndSender === true ? '1' : '0',
          },
        },
        { signal: each, retry: false },
      );
      this._assertTaken(body);
      return { to, isAccepted: true, messageId };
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
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** EbulkSMS's status of an error (`INVALID_SENDER`), when it is a known one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined || CODES[code] === undefined ? undefined : code;
  }

  /**
   * The message every recipient shares.
   * @throws {SmsInvalidError} with the `field`, for what the API cannot take.
   */
  private _messageOf(wire: WireSms): Record<string, string> {
    const { from } = wire;
    const text = wire.text ?? '';
    if (wire.template !== undefined) {
      this._refuse('template');
    }
    if (smsSegmentTool.of(text).segments > MAX_SEGMENTS) {
      this._refuse('text');
    }
    if (from === undefined) {
      // Required on every message.
      return this._refuse('from');
    }
    const sender = from.value.replace(/^\+/, '');
    if (from.kind !== 'alphanumeric' && sender.length > MAX_SENDER_DIGITS) {
      this._refuse('from');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    return { sender, messagetext: text, flash: '0' };
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * Checks that the answer (with a `200`) took the message: `SUCCESS`, for a number that counted.
   * @throws {SmsProviderError} for an unknown status or none, since the message may have gone; the
   * class of a known one.
   * @throws {SmsInvalidNumberError} for a success that counts no valid number.
   */
  private _assertTaken(body: unknown): void {
    const code = this._codeOf(body);
    const isCounted = Number(this._responseOf(body)?.['totalsent'] ?? 1) !== 0;
    if (code === SUCCESS && isCounted) {
      return;
    }
    const cls = code === SUCCESS ? SmsInvalidNumberError : (CODES[code ?? ''] ?? SmsProviderError);
    throw new cls({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      reason: code === SUCCESS ? NO_VALID_RECIPIENT : (code ?? NOT_ANSWERED),
      $sensitive: { body },
    });
  }

  /** The status of an answer: `response.status`, or a status alone as plain text. */
  private _codeOf(body: unknown): string | undefined {
    const value = this._responseOf(body)?.['status'] ?? this._parsedOf(body);
    const code = typeof value === 'string' ? value.trim() : '';
    return CODE.test(code) ? code : undefined;
  }

  /** The `response` of an answer. */
  private _responseOf(body: unknown): Readonly<Record<string, unknown>> | undefined {
    const answer = this._parsedOf(body);
    const response =
      typeof answer === 'object' && answer !== null && 'response' in answer
        ? answer.response
        : undefined;
    return typeof response === 'object' && response !== null
      ? (response as Readonly<Record<string, unknown>>)
      : undefined;
  }

  /** A body as JSON, whatever type the answer named; its text when it is none. */
  private _parsedOf(body: unknown): unknown {
    const text = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof text !== 'string') {
      return text;
    }
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}
