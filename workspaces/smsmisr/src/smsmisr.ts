import { randomUUID } from 'node:crypto';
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
  type SmsTemplate,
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
  SMS_SMSMISR_BASE_URL,
  SmsSmsmisrConfig,
  type SmsSmsmisrOptions,
} from './config/smsmisr.config.ts';

/** The setup of `SmsSmsmisr`: `.configure(...)`, `.attach()`. */
export class SmsSmsmisrSetup extends SmsSetup<SmsSmsmisr, SmsSmsmisrOptions> {}

/** The most parts of a text (`body`). */
export const SMS_SMSMISR_MAX_SEGMENTS = 5;

/**
 * The classes of the API's error codes (`error`), whatever the status of the answer. The guide and
 * the data sheet name a few of them; the others are those the provider's own simulator answers.
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  invalid_credentials: SmsAuthenticationError,
  forbidden: SmsAuthenticationError, // the key lacks the permission
  sms_forbidden: SmsAuthenticationError, // the sender is not one of the account
  sms_invalid_destination: SmsInvalidNumberError,
  invalid_input: SmsRejectedError, // a missing or wrong field
  sms_invalid_body: SmsRejectedError,
  sms_part_limit: SmsRejectedError, // more than 5 parts
  request_too_large: SmsRejectedError, // more than 16 KiB
  sms_route_unavailable: SmsRejectedError, // the sender has no route to the network of the number
  otp_invalid_code: SmsRejectedError,
  otp_template_unavailable: SmsRejectedError,
  wallet_credit_unavailable: SmsQuotaError,
  rate_limited: SmsQuotaError,
  otp_rate_limited: SmsQuotaError,
  temporarily_unavailable: SmsUnavailableError,
  sms_key_conflict: SmsProviderError, // the key was used: a message of it may have gone
  unexpected: SmsProviderError,
};

/** The form of a code of the API; a text is none, as it may hold a number. */
const CODE = /^[a-z][a-z0-9_]{0,63}$/;

/** A sender: letters, digits and the listed signs, one space between words. */
const SENDER = /^[A-Za-z0-9\-=>^.&%*]+(?: [A-Za-z0-9\-=>^.&%*]+)*$/;

/** The code of an OTP template: one of the system's (`sys-en`) or an approved one of the account. */
const TEMPLATE = /^(?:sys-[a-z]{2}|tpl-[0-9a-f]{32})$/;

/** The one-time code of a template: 1 to 8 ASCII letters or digits. */
const OTP = /^[A-Za-z0-9]{1,8}$/;

/** The status of a message the platform refused. */
const REJECTED = 'Rejected';

/** The reason of a send whose answer does not say what became of the message. */
const NOT_ANSWERED = 'not-answered';

/** An object of an answer, its fields unread. */
type Fields = Readonly<Record<string, unknown>>;

/** What every recipient of a message shares: where it goes and its body. */
interface SmsmisrCall {
  /** `messages` for a text, `otp` for a template. */
  readonly path: string;
  /** The field that holds the number. */
  readonly numberKey: string;
  readonly fields: Fields;
}

/**
 * SMS Misr (Egypt) over its API v2 (`POST /messages`), through `HttpClient` of `@leyyo/http`,
 * without an SDK. `SmsSmsmisr.configure(SMS_SMSMISR_CONFIG)` reads `SMS_SMSMISR_*`,
 * `.configure({ clientId, apiKey, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * One recipient per call, each with an id of its own; a template goes to `POST /otp`, whose
 * templates hold one code. The campaigns of the API are not used: they need a preview, polling and
 * a confirmation. Send times and validities are refused, a reference and tags dropped. Opening
 * makes no call; `ping` reads the senders. SMS Misr posts no delivery reports of SMS.
 */
export class SmsSmsmisr extends SmsBase<HttpClient, SmsSmsmisrOptions> {
  /** The signs SMS Misr lists for a sender ID (`9ACME &^%7`). */
  override readonly senderChars: readonly string[] = ['-', '=', '>', '^', '.', '&', '%', '*'];

  /** The setup of an SMS Misr connection; `main` without a name. */
  static create(name?: string): SmsSmsmisrSetup {
    return new SmsSmsmisrSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsmisr(n, settings, hooks),
      SmsSmsmisrConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmsmisrOptions, SmsSmsmisrOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsmisr', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmsmisrOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsmisr.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { clientId, apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!clientId || clientId.trim() === '' || !apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smsmisr.missing-credentials',
        'An SMS Misr connection needs the account ID and an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMS Misr takes the account ID in the header X-Client-Id and an API key as Bearer; both are under "Integrations" of the account. The user name and password of the older API do not work with API v2.',
          fix: 'Give SMS_SMSMISR_CLIENT_ID and SMS_SMSMISR_API_KEY, a key with the permission "Send SMS".',
        },
      );
    }
    const headers = { 'x-client-id': clientId.trim(), authorization: `Bearer ${apiKey.trim()}` };
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsmisr',
        baseUrl: baseUrl ?? SMS_SMSMISR_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        // Both of the API's headers; a client takes a token provider or a signer, not both.
        signer: () => headers,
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
   * Reads the senders of the account (`GET /senders`), which every key that may send can read; it
   * proves the credentials and sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('senders', { signal, retry: false });
    const answer = this._fieldsOf(this._parsedOf(body));
    if (answer['ok'] !== true) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const { path, numberKey, fields } = this._callOf(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const { body } = await native.post(
        path,
        { ...fields, [numberKey]: to },
        {
          // Required by the API. The driver never sends twice, so every call has a key of its own.
          headers: { 'Idempotency-Key': randomUUID() },
          signal: each,
          retry: false,
        },
      );
      const answer = this._fieldsOf(this._parsedOf(body));
      const data = this._fieldsOf(answer['data']);
      const { id, parts } = data;
      if (
        answer['ok'] !== true ||
        typeof id !== 'string' ||
        id.trim() === '' ||
        data['status'] === REJECTED
      ) {
        throw this._failureOf(answer, 'send');
      }
      return {
        to,
        isAccepted: true,
        messageId: id,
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
    if (status === 409) {
      // "State, funds, routing or request-key conflict": it does not say that nothing went.
      return SmsProviderError;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The API's error code (`sms_part_limit`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /**
   * The path and the body every recipient of a message shares.
   * @throws {SmsInvalidError} with the `field`, for what the API cannot take.
   */
  private _callOf(wire: WireSms): SmsmisrCall {
    const { from, template, text = '' } = wire;
    if (from === undefined || from.kind === 'phone' || !SENDER.test(from.value)) {
      // An approved sender of the account, required on every message.
      return this._refuse('from');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    if (template !== undefined) {
      return {
        path: 'otp',
        numberKey: 'to',
        fields: { sender: from.value, templateCode: template.id, code: this._otpOf(template) },
      };
    }
    // The platform sends every line break as CRLF, which counts as two characters.
    const { segments } = smsSegmentTool.of(text.replace(/\r\n|\r|\n/g, '\r\n'));
    if (segments > SMS_SMSMISR_MAX_SEGMENTS) {
      this._refuse('text');
    }
    return {
      path: 'messages',
      numberKey: 'destination',
      fields: { sender: from.value, body: text },
    };
  }

  /** The code of a template: `data` holds `code` and nothing else. */
  private _otpOf(template: SmsTemplate): string {
    const { code, ...others } = template.data ?? {};
    if (
      !TEMPLATE.test(template.id) ||
      code === undefined ||
      !OTP.test(code) ||
      Object.keys(others).length > 0
    ) {
      return this._refuse('template');
    }
    return code;
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * The error of an answer that took no message (with a `2xx`): the class of its code, refused for
   * a message marked as rejected; else `SmsProviderError`, since the message may have gone.
   */
  private _failureOf(answer: Fields, op: string): BaseError {
    const code = this._codeOf(answer);
    const isRejected = code === undefined && this._fieldsOf(answer['data'])['status'] === REJECTED;
    const cls = CODES[code ?? ''] ?? (isRejected ? SmsRejectedError : SmsProviderError);
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      reason: code ?? (isRejected ? 'rejected' : NOT_ANSWERED),
      $sensitive: { body: answer },
    });
  }

  /** The `error` of an answer that has the form of a code, whatever form its body came in. */
  private _codeOf(answer: unknown): string | undefined {
    const { error } = this._fieldsOf(this._parsedOf(answer));
    return typeof error === 'string' && CODE.test(error) ? error : undefined;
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
}
