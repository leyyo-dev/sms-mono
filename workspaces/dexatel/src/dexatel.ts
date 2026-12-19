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
  type WireSender,
  type WireSms,
} from '@leyyo/sms';
import { webhookHmac } from '@leyyo/webhook-signature';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_DEXATEL_BASE_URL,
  SmsDexatelConfig,
  type SmsDexatelOptions,
} from './config/dexatel.config.ts';

/** The setup of `SmsDexatel`: `.configure(...)`, `.attach()`. */
export class SmsDexatelSetup extends SmsSetup<SmsDexatel, SmsDexatelOptions> {}

/** The longest text Dexatel takes (`data.text`, code `1510`), in characters. */
export const SMS_DEXATEL_MAX_TEXT = 1000;

/** The path of the send. */
const PATH = 'v1/messages';

/** The path of the senders of the account, the free call of `ping`. */
const PING_PATH = 'v1/senders';

/** The longest `payload`, which carries the caller's reference (code `1705`). */
const MAX_PAYLOAD = 500;

/** The statuses of a send's answer that mean the recipient was not taken. */
const REFUSED_STATUSES = ['failed', 'rejected', 'blocked', 'unsubscribed', 'expired'];

/**
 * The statuses of Dexatel's delivery reports and of its messages (any case: the docs list
 * `DELIVERED`, the example sends `delivered`).
 */
const DEXATEL_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  enroute: 'sent',
  sent: 'sent',
  delivered: 'delivered',
  read: 'delivered', // Viber and WhatsApp only; read implies delivered
  failed: 'failed',
  rejected: 'rejected',
  blocked: 'rejected',
  unsubscribed: 'rejected',
  expired: 'expired',
};

/** A message of Dexatel's answer (`MessageResponseDto`). */
interface DexatelMessage {
  readonly id?: unknown;
  readonly to?: unknown;
  readonly status?: unknown;
  readonly segment_count?: unknown;
}

/**
 * Dexatel's error codes (`errors[].code` of a `400`). Sender codes are an authentication error: a
 * sender the account may not use.
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '1005': SmsRejectedError, // invalid JSON body
  '1007': SmsRejectedError, // `data` is missing
  '1503': SmsRejectedError, // the sender is missing
  '1504': SmsAuthenticationError, // an invalid sender
  '1505': SmsAuthenticationError, // the sender is not found
  '1506': SmsInvalidNumberError, // the recipients are missing
  '1507': SmsRejectedError, // too many recipients
  '1508': SmsRejectedError, // `data.text` is required
  '1510': SmsRejectedError, // the text is too long
  '1515': SmsRejectedError, // an invalid channel
  '1518': SmsRejectedError, // no images on SMS
  '1519': SmsRejectedError, // no buttons on SMS
  '1523': SmsInvalidNumberError, // invalid recipient number(s)
  '1524': SmsAuthenticationError, // the account is not activated yet
  '1525': SmsQuotaError, // the test message limit is reached
  '1530': SmsRejectedError, // a blocked number
  '1531': SmsRejectedError, // a blocked country
  '1535': SmsProviderError, // the opt-out link could not be made
  '1588': SmsQuotaError, // the message limit of the country is reached
  '1589': SmsUnavailableError, // the account is being prepared; try again in a few seconds
  '1590': SmsQuotaError, // the message limit of the number is reached
  '1595': SmsAuthenticationError, // an invalid sender
  '1625': SmsAuthenticationError, // the sender is blocked
  '1705': SmsRejectedError, // an invalid payload
};

/**
 * Dexatel over its Messages API (`POST /v1/messages`), restricted to the SMS channel
 * (`channel: 'SMS'`), through `HttpClient` of `@leyyo/http`, without an SDK: a JSON body in
 * `data`, the API key in the header `X-Dexatel-Key` (the client's `signer`).
 * `SmsDexatel.configure(SMS_DEXATEL_CONFIG)` reads `SMS_DEXATEL_*`, `.configure({ apiKey })` takes
 * the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * The API takes up to 10 numbers a call but documents the answer of one message only, so every
 * recipient goes as a call of its own (`deliverEach`), answering its message id. Templates, send
 * times and validities are refused, tags dropped; the caller's reference goes as `payload`, which
 * comes back in the delivery reports. Opening makes no call; `ping` lists the senders.
 */
export class SmsDexatel extends SmsBase<HttpClient, SmsDexatelOptions> {
  /** The setup of a Dexatel connection; `main` without a name. */
  static create(name?: string): SmsDexatelSetup {
    return new SmsDexatelSetup(
      name,
      (settings, n, _library, hooks) => new SmsDexatel(n, settings, hooks),
      SmsDexatelConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsDexatelOptions, SmsDexatelOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('dexatel', name, settings, undefined, hooks);
  }

  /**
   * A delivery report (`{ data: { message_id, status, channel, to, ... } }` posted to the
   * webhook's address): `X-Dexatel-Signature` is the HMAC-SHA256 of the raw body keyed with the
   * webhook's secret, compared in constant time as base64 (the docs' example) or hex. A report of
   * another channel or event is left out. The `timestamp` carries no offset, so it is left out.
   * @see https://developers.dexatel.com/docs/webhooks-delivery
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this._checkSignature(wire);
    const data = this.reportJsonOf(wire)['data'];
    if (typeof data !== 'object' || data === null) {
      throw this.refuseReport('a body without data');
    }
    const items: readonly unknown[] = Array.isArray(data) ? data : [data];
    return items.flatMap((r: unknown): SmsReport[] => {
      const item = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      const messageId = this._textOf(item['message_id']);
      const channel = this._textOf(item['channel'])?.toLowerCase();
      const event = this._textOf(item['event'])?.toLowerCase();
      if (
        messageId === undefined ||
        (channel !== undefined && channel !== 'sms') ||
        (event !== undefined && event !== 'delivery')
      ) {
        return [];
      }
      const providerStatus = this._textOf(item['status']) ?? '';
      const to = this._textOf(item['to']);
      return [
        {
          messageId,
          ...(to === undefined ? {} : { to: `+${to.replace(/\D/g, '')}` }),
          status: DEXATEL_STATUSES[providerStatus.toLowerCase()] ?? 'unknown',
          providerStatus,
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsDexatelOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.dexatel.missing-api-key`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.dexatel.missing-api-key',
        'A Dexatel connection needs the API key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Dexatel authenticates every call by the API key of the account, sent in the X-Dexatel-Key header.',
          fix: 'Give SMS_DEXATEL_API_KEY, an API key of the Dexatel dashboard.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'dexatel',
        baseUrl: baseUrl ?? SMS_DEXATEL_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ 'X-Dexatel-Key': apiKey }),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Lists one sender of the account: free, and it checks the API key. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await native.get(PING_PATH, { query: { page_size: 1 }, signal, retry: false });
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const from = this._check(wire);
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post(PATH, this._requestOf(wire, from, to), {
        signal: each,
        retry: false,
      });
      return this._resultOf(to, body);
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
    const code = this._codeOf(e.sensitive['body']);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** Dexatel's code of an error answer (`1523`, `1588`), the `reason` of the mapped class. */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /**
   * What the SMS channel cannot take, refused before the call; answers the sender.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): WireSender {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // Dexatel's templates take positional variables, not named data.
      refuse('template');
    }
    if ((wire.text ?? '').length > SMS_DEXATEL_MAX_TEXT) {
      refuse('text');
    }
    if (wire.sendAt !== undefined) {
      // The API has no send time.
      refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      refuse('validity');
    }
    // `from` is required in every message.
    return wire.from ?? refuse('from');
  }

  /** The request of one recipient: the SMS channel, numbers as digits, the reference as payload. */
  private _requestOf(wire: WireSms, from: WireSender, to: string): Record<string, unknown> {
    const reference = wire.reference;
    return {
      data: {
        channel: 'SMS',
        from: from.kind === 'phone' ? this._digitsOf(from.value) : from.value,
        to: [this._digitsOf(to)],
        text: wire.text ?? '',
        // The numbers are E.164 already: no 0 is taken off after the country code.
        number_formatting: false,
        ...(reference === undefined || reference.length > MAX_PAYLOAD
          ? {}
          : { payload: reference }),
      },
    };
  }

  /**
   * The result of one recipient: the `id` of its message, refused for a status that is not taken
   * (with the status as `reason`), else its `segment_count` as segments.
   * @throws {SmsProviderError} for an answer without an id.
   */
  private _resultOf(to: string, body: unknown): SmsRecipientResult {
    const message = this._messageOf(body);
    const id = this._textOf(message?.id);
    if (id === undefined) {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    const status = this._textOf(message?.status)?.toLowerCase();
    if (status !== undefined && REFUSED_STATUSES.includes(status)) {
      return { to, isAccepted: false, messageId: id, reason: status };
    }
    const segments = Number(message?.segment_count);
    return {
      to,
      isAccepted: true,
      messageId: id,
      ...(Number.isInteger(segments) && segments > 0 ? { segments } : {}),
    };
  }

  /** The message of an answer: the object itself, or in `data` (an object or the first of a list). */
  private _messageOf(body: unknown): DexatelMessage | undefined {
    if (typeof body !== 'object' || body === null) {
      return undefined;
    }
    const data: unknown = 'data' in body ? body.data : body;
    const first: unknown = Array.isArray(data) ? (data as unknown[])[0] : data;
    return typeof first === 'object' && first !== null ? first : undefined;
  }

  /** The code of an error answer: `code` of the first entry of `errors`, or a `code` of its own. */
  private _codeOf(body: unknown): string | undefined {
    if (typeof body !== 'object' || body === null) {
      return undefined;
    }
    if ('errors' in body && Array.isArray(body.errors)) {
      const [first] = body.errors as unknown[];
      return typeof first === 'object' && first !== null && 'code' in first
        ? this._textOf(first.code)
        : undefined;
    }
    return 'code' in body ? this._textOf(body.code) : undefined;
  }

  /**
   * Checks `X-Dexatel-Signature`: the HMAC-SHA256 of the raw body keyed with the webhook's secret,
   * as base64 or hex (any case).
   * @throws {SmsReportSignatureError} for another or none; {DeveloperError}
   * `leyyo.sms.dexatel.no-webhook-secret` when the options give no secret.
   */
  private _checkSignature(wire: WireReport): void {
    const { webhookSecret } = this.resolved();
    if (webhookSecret === undefined || webhookSecret === '') {
      throw new DeveloperError(
        'leyyo.sms.dexatel.no-webhook-secret',
        'Dexatel delivery reports need the secret of their webhook',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Dexatel signs every delivery report with the secret given when its webhook was created; it is needed to check them.',
          fix: 'Set SMS_DEXATEL_WEBHOOK_SECRET to the secret of the DELIVERY webhook of the account.',
        },
      );
    }
    const given = wire.headers['x-dexatel-signature'];
    if (given === undefined || given === '') {
      throw this.refuseReport('no X-Dexatel-Signature');
    }
    const base64 = webhookHmac.hmac('sha256', webhookSecret, wire.bytes, 'base64');
    const hex = webhookHmac.hmac('sha256', webhookSecret, wire.bytes, 'hex');
    if (!webhookHmac.isEqual(base64, given) && !webhookHmac.isEqual(hex, given.toLowerCase())) {
      throw this.refuseReport('X-Dexatel-Signature does not match');
    }
  }

  /** A number as Dexatel takes it: the country code and the number, digits only. */
  private _digitsOf(value: string): string {
    return value.replace(/\D/g, '');
  }

  /** A code or a text as a string; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  }
}
