import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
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
  SMS_SENDSMS_BASE_URL,
  SmsSendsmsConfig,
  type SmsSendsmsOptions,
} from './config/sendsms.config.ts';

/** The setup of `SmsSendsms`: `.configure(...)`, `.attach()`. */
export class SmsSendsmsSetup extends SmsSetup<SmsSendsms, SmsSendsmsOptions> {}

/** The longest text (`body`), in characters. */
export const SMS_SENDSMS_MAX_TEXT = 8000;

/** How old or how far ahead the time of a webhook's signature may be: 300 seconds. */
const SIGNATURE_TOLERANCE_S = 300;

/** The classes of the API's error codes (`error`), whatever the status of the answer. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  invalid_key: SmsAuthenticationError, // missing, wrong, expired or revoked
  missing_scope: SmsAuthenticationError, // the key may not send SMS
  key_unusable: SmsAuthenticationError, // the account of the key is not active
  policy_denied: SmsAuthenticationError, // the policy of the key forbids it; repeated ones suspend the key
  account_suspended: SmsAuthenticationError, // unpaid invoices
  channel_not_active: SmsAuthenticationError, // SMS is not active on the account
  invalid_phone_number: SmsInvalidNumberError,
  validation_error: SmsRejectedError,
  message_too_long: SmsRejectedError,
  sender_not_allowed: SmsRejectedError, // not approved for the country of the recipient
  recipient_blocklisted: SmsRejectedError, // the recipient sent STOP
  price_not_configured: SmsRejectedError, // the destination has no price on the account
  delivery_failed: SmsRejectedError, // the network refused it, not billed (502)
  invalid_idempotency_key: SmsRejectedError,
  idempotency_conflict: SmsRejectedError,
  out_of_credit: SmsQuotaError,
  insufficient_funds: SmsQuotaError,
  budget_exceeded: SmsQuotaError, // the monthly budget the account set itself
  rate_limit_exceeded: SmsQuotaError,
  rate_limited_key: SmsQuotaError,
  too_many_attempts: SmsQuotaError, // too many failed authentications from the address
  idempotency_unavailable: SmsUnavailableError, // not sent, try again shortly
  idempotency_in_progress: SmsProviderError, // the first request still runs: it may be sent
  internal_error: SmsProviderError,
};

/** The form of an error code, a stable name that is no display text. */
const CODE = /^[a-z][a-z0-9_]{0,63}$/;

/** The statuses of a message the API took; `sandbox` is what a test key answers. */
const TAKEN: ReadonlySet<string> = new Set(['queued', 'sent', 'delivered', 'sandbox']);

/** The statuses of a message that does not go. */
const REFUSED: ReadonlySet<string> = new Set(['failed', 'undelivered']);

/** The statuses of a message in a webhook. */
const STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  queued: 'queued',
  sent: 'sent',
  delivered: 'delivered',
  undelivered: 'failed',
  failed: 'failed',
};

/** The reason of a send whose answer does not say what became of the message. */
const NOT_ANSWERED = 'not-answered';

/** An object of an answer or a webhook, its fields unread. */
type Fields = Readonly<Record<string, unknown>>;

/**
 * SendSMS.ro (Romania) over the REST API of sendSMS Hub (`POST /v1/messages`), its newer API,
 * through `HttpClient` of `@leyyo/http`, without an SDK. `SmsSendsms.configure(SMS_SENDSMS_CONFIG)`
 * reads `SMS_SENDSMS_*`, `.configure({ apiKey, from })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * The older JSON API (`api.sendsms.ro/json`) is not used: it takes the user name and the password
 * only in the address. One recipient per call, each with an id of its own. Templates, send times
 * and validities are refused; a reference and tags go as `metadata`. Opening makes no call; `ping`
 * reads the key.
 */
export class SmsSendsms extends SmsBase<HttpClient, SmsSendsmsOptions> {
  /** `.`, as in `Info.SMS`, a sender every account has. */
  override readonly senderChars: readonly string[] = ['.'];

  /** The setup of a SendSMS connection; `main` without a name. */
  static create(name?: string): SmsSendsmsSetup {
    return new SmsSendsmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsSendsms(n, settings, hooks),
      SmsSendsmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSendsmsOptions, SmsSendsmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('sendsms', name, settings, undefined, hooks);
  }

  /**
   * A webhook event (JSON), checked by `X-SendSMS-Signature` (`t=<unix>,v1=<hex>`): the
   * HMAC-SHA256 of `<t>.<body>` under the signing secret of the endpoint (`reportSecret`), at most
   * 5 minutes old. `message.status` of an SMS answers one report; any other event is checked and
   * answers none.
   * @see https://app.sendsms.ro/help/guides/api-webhooks
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this._checkSignature(wire);
    const event = this.reportJsonOf(wire);
    const data = this._fieldsOf(event['data']);
    const messageId = this._textOf(data['id']);
    if (
      event['event'] !== 'message.status' ||
      data['channel'] !== 'sms' ||
      messageId === undefined
    ) {
      return [];
    }
    const providerStatus = this._textOf(data['status']) ?? '';
    const status = STATUSES[providerStatus] ?? 'unknown';
    const recipient = this._textOf(data['recipient'])?.replace(/^\+/, '');
    // `error_message` is the words of a carrier, so only the code is a reason.
    const reason = this._textOf(data['error_code']) ?? providerStatus;
    // A message refused at once has no delivery receipt: then the time of the event.
    const at = this._isoOf(data['dlr_received_at']) ?? this._isoOf(event['created_at']);
    return [
      {
        messageId,
        ...(recipient === undefined ? {} : { to: `+${recipient}` }),
        status,
        providerStatus,
        ...((status !== 'failed' && status !== 'unknown') || reason === '' ? {} : { reason }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSendsmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.sendsms.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.sendsms.missing-credentials',
        'A SendSMS connection needs an API key of sendSMS Hub',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The driver calls the API of sendSMS Hub, which takes an API key (ss_live_...) made in the console under "API Keys"; the user name and password of the older JSON API do not work there.',
          fix: 'Give SMS_SENDSMS_API_KEY, a key with the right messages:sms:send.',
        },
      );
    }
    const token = apiKey.trim();
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'sendsms',
        baseUrl: baseUrl ?? SMS_SENDSMS_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider: () => Promise.resolve(token),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Reads the key's own description (`GET /v1`), which proves the key; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('v1', { signal, retry: false });
    const answer = this._fieldsOf(this._parsedOf(body));
    if (answer['error'] !== undefined || typeof answer['key'] !== 'object') {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const fields = this._bodyOf(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const { body } = await native.post(
        'v1/messages',
        { ...fields, recipient: to },
        {
          // The driver never sends twice; the key guards a resend lower in the stack (a proxy).
          headers: { 'Idempotency-Key': randomUUID() },
          signal: each,
          retry: false,
        },
      );
      const answer = this._fieldsOf(this._parsedOf(body));
      const messageId = this._textOf(answer['id']);
      if (
        answer['error'] !== undefined ||
        messageId === undefined ||
        !TAKEN.has(this._textOf(answer['status']) ?? '')
      ) {
        throw this._failureOf(answer, 'send');
      }
      const parts = answer['parts'];
      return {
        to,
        isAccepted: true,
        messageId,
        ...(typeof parts === 'number' && Number.isInteger(parts) && parts > 0
          ? { segments: parts }
          : {}),
      };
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
    if (status === 402) {
      // The status of the API for a missing balance and a spent budget.
      return SmsQuotaError;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The API's error code (`out_of_credit`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /**
   * The body every recipient of a message shares.
   * @throws {SmsInvalidError} with the `field`, for what the API cannot take.
   */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { from, reference, tags, text = '' } = wire;
    if (wire.template !== undefined) {
      this._refuse('template');
    }
    if (text.length > SMS_SENDSMS_MAX_TEXT) {
      this._refuse('text');
    }
    if (from === undefined || from.kind === 'phone') {
      // An approved sender of the account, at most 11 characters, required on every message.
      return this._refuse('from');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    const metadata = {
      ...(reference === undefined ? {} : { reference }),
      ...(tags.length === 0 ? {} : { tags }),
    };
    return {
      channel: 'sms',
      sender_id: from.value,
      body: text,
      ...(Object.keys(metadata).length === 0 ? {} : { metadata }),
    };
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * The error of an answer that took no message (with a `2xx`): the class of its code, refused for
   * a message marked as failed; else `SmsProviderError`, since the message may have gone.
   */
  private _failureOf(answer: Fields, op: string): BaseError {
    const isRefused = REFUSED.has(this._textOf(answer['status']) ?? '');
    const given = this._codeOf(answer) ?? this._nameOf(answer['error_code']);
    const cls = CODES[given ?? ''] ?? (isRefused ? SmsRejectedError : SmsProviderError);
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      reason: given ?? (isRefused ? this._textOf(answer['status']) : NOT_ANSWERED),
      $sensitive: { body: answer },
    });
  }

  /**
   * Checks `X-SendSMS-Signature` over the exact bytes, in constant time; for 24 hours after a
   * rotation it carries two signatures, and one that matches is enough.
   * @throws {SmsReportSignatureError} for another, an old one or none; {DeveloperError}
   * `leyyo.sms.sendsms.no-report-secret` when the options give no secret.
   */
  private _checkSignature(wire: WireReport): void {
    const { reportSecret } = this.resolved();
    if (reportSecret === undefined || reportSecret.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.sendsms.no-report-secret',
        'SendSMS webhooks need the signing secret of their endpoint',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'sendSMS Hub signs every webhook with the secret (whsec_...) it shows once when the endpoint is made; it is needed to check them.',
          fix: 'Give SMS_SENDSMS_REPORT_SECRET, the secret of the endpoint; "Rotate secret" on the Webhooks page makes a new one.',
        },
      );
    }
    const parts = (wire.headers['x-sendsms-signature'] ?? '').split(',').map((p) => p.trim());
    const time = parts.find((p) => p.startsWith('t='))?.slice(2) ?? '';
    if (!/^\d{1,12}$/.test(time)) {
      throw this.refuseReport('no X-SendSMS-Signature with a time');
    }
    if (Math.abs(Date.now() / 1000 - Number(time)) > SIGNATURE_TOLERANCE_S) {
      throw this.refuseReport('the time of X-SendSMS-Signature is outside 5 minutes');
    }
    const expected = createHmac('sha256', reportSecret.trim())
      .update(`${time}.`)
      .update(wire.bytes)
      .digest();
    const isSigned = parts
      .filter((p) => p.startsWith('v1='))
      .map((p) => Buffer.from(p.slice(3), 'hex'))
      .some((given) => given.length === expected.length && timingSafeEqual(given, expected));
    if (!isSigned) {
      throw this.refuseReport('X-SendSMS-Signature does not match');
    }
  }

  /** The `error` of an answer, whatever form its body came in. */
  private _codeOf(answer: unknown): string | undefined {
    return this._nameOf(this._fieldsOf(this._parsedOf(answer))['error']);
  }

  /** A value that has the form of a code; never a text that may hold a number or a message. */
  private _nameOf(value: unknown): string | undefined {
    return typeof value === 'string' && CODE.test(value) ? value : undefined;
  }

  /** The JSON of a text or bytes body (an answer of another content type); else as it is. */
  private _parsedOf(answer: unknown): unknown {
    const text = answer instanceof Uint8Array ? new TextDecoder().decode(answer) : answer;
    if (typeof text !== 'string') {
      return text;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  /** An object's fields; none for anything else. */
  private _fieldsOf(value: unknown): Fields {
    return typeof value === 'object' && value !== null ? (value as Fields) : {};
  }

  /** The ISO time of Unix seconds. */
  private _isoOf(value: unknown): string | undefined {
    return typeof value === 'number' && value > 0 && value < 1e11
      ? new Date(value * 1000).toISOString()
      : undefined;
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }
}
