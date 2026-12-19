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
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { webhookHmac } from '@leyyo/webhook-signature';
import {
  SMS_GATEWAYAPI_BASE_URLS,
  SmsGatewayapiConfig,
  type SmsGatewayapiOptions,
} from './config/gatewayapi.config.ts';

/** The setup of `SmsGatewayapi`: `.configure(...)`, `.attach()`. */
export class SmsGatewayapiSetup extends SmsSetup<SmsGatewayapi, SmsGatewayapiOptions> {}

/** The most messages of one request (`messages` of `POST /mobile/multi`), one per recipient. */
export const SMS_GATEWAYAPI_MAX_RECIPIENTS = 1000;

/** The longest text the API takes: 39,015 characters (`message`). */
export const SMS_GATEWAYAPI_MAX_TEXT = 39_015;

/** The longest validity the API takes, also its default: 5 days (`expiration`). */
const MAX_VALIDITY_MS = 5 * 24 * 60 * 60 * 1000;

/** The shortest sender (`sender`): 3 characters. */
const MIN_SENDER = 3;

/** The platforms of GatewayAPI. */
const REGIONS: readonly string[] = Object.keys(SMS_GATEWAYAPI_BASE_URLS);

/** The statuses of a report that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/** The event types of status reports; the others (incoming messages) answer no report. */
const STATUS_EVENTS: readonly string[] = ['message.status.sms', 'message.status.rcs'];

/**
 * The statuses of GatewayAPI's status events (`event.status`): the SMPP states, the extra ones
 * of its delivery states page and `READ` of RCS.
 */
const GATEWAYAPI_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  WAITING: 'queued', // saved, no status yet
  SCHEDULED: 'queued',
  BUFFERED: 'sent', // in a queue towards the network
  ENROUTE: 'sent', // sent to the network
  ACCEPTED: 'sent', // the operator took it on the user's behalf; no handset receipt follows
  DELIVERED: 'delivered',
  READ: 'delivered', // RCS: read implies delivered
  EXPIRED: 'expired',
  UNDELIVERABLE: 'failed',
  DELETED: 'failed',
  SKIPPED: 'failed', // deliberately ignored by network rules
  REJECTED: 'rejected', // filtered, blocked or no credit
  UNKNOWN: 'unknown',
};

/**
 * GatewayAPI's API error codes (`code` of an error answer in the legacy form, `0x02..`), which say
 * more than the status.
 * @see https://gatewayapi.com/docs/error-codes/
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '0x0210': SmsAuthenticationError, // invalid username
  '0x0211': SmsAuthenticationError, // invalid password
  '0x0212': SmsAuthenticationError, // invalid IP address
  '0x0213': SmsAuthenticationError, // unauthorized IP address
  '0x0214': SmsRejectedError, // temporary blacklist of the MSISDN
  '0x0215': SmsRejectedError, // MSISDN blacklisted
  '0x0216': SmsQuotaError, // insufficient credit
  '0x0217': SmsAuthenticationError, // unauthorized destination country
  '0x021D': SmsAuthenticationError, // SMS not enabled for the account
  '0x021F': SmsAuthenticationError, // unauthorized operator
  '0x0229': SmsAuthenticationError, // invalid token
  '0x022A': SmsAuthenticationError, // account frozen
  '0x0310': SmsRejectedError, // the same recipient more than once
  '0x0312': SmsRejectedError, // filtered by content
  '0x0313': SmsInvalidNumberError, // a recipient of a blocked country
};

/** One answered message: its id, recipient and reference. */
interface GatewayapiResponse {
  readonly msg_id?: unknown;
  readonly recipient?: unknown;
}

/** The answer of `POST /mobile/multi`. */
interface GatewayapiAnswer {
  readonly responses?: unknown;
}

/**
 * GatewayAPI over its Mobile Messaging API (`POST /mobile/multi`), through `HttpClient` of
 * `@leyyo/http`, without the SDK: one message object per recipient in one request, the API token
 * in `Authorization: Token <token>` (the client's `signer`). `SmsGatewayapi.configure(
 * SMS_GATEWAYAPI_CONFIG)` reads `SMS_GATEWAYAPI_*`, `.configure({ token, region })` takes the
 * options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * GatewayAPI answers `202` with a `msg_id` per recipient (a ULID), and checks the whole request
 * first: any invalid message fails it (`422`). Templates and send times are refused, tags
 * dropped; the caller's reference goes as `reference`, echoed in the status events. The API has
 * no call that sends nothing, so `ping` checks only that the connection is open. The legacy REST
 * API (`/rest/mtsms`) is not used: GatewayAPI deprecates it.
 */
export class SmsGatewayapi extends SmsBase<HttpClient, SmsGatewayapiOptions> {
  /** The setup of a GatewayAPI connection; `main` without a name. */
  static create(name?: string): SmsGatewayapiSetup {
    return new SmsGatewayapiSetup(
      name,
      (settings, n, _library, hooks) => new SmsGatewayapi(n, settings, hooks),
      SmsGatewayapiConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsGatewayapiOptions, SmsGatewayapiOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('gatewayapi', name, settings, undefined, hooks);
  }

  /**
   * A webhook event (`{ event_id, timestamp, event_type, event }`), checked by its signature:
   * `Signature: v1=<hex>` is the HMAC-SHA256 of the raw body, keyed with the secret of the webhook
   * (`reportSecret`), compared in constant time. A status event (`message.status.sms`,
   * `message.status.rcs`) answers one report; any other event (an incoming message) is checked and
   * answers none.
   * @see https://gatewayapi.com/docs/message/overview/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this._checkSignature(wire);
    const json = this.reportJsonOf(wire);
    const type = json['event_type'];
    if (typeof type !== 'string' || !STATUS_EVENTS.includes(type)) {
      return [];
    }
    const event = json['event'];
    if (typeof event !== 'object' || event === null || Array.isArray(event)) {
      throw this.refuseReport('a status event without event');
    }
    const fields = event as Readonly<Record<string, unknown>>;
    const messageId = this._textOf(fields['msg_id']);
    return messageId === undefined ? [] : [this._reportOf(messageId, fields)];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the region's is the provider's `https` address.
   */
  protected override transportOf(options: SmsGatewayapiOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.gatewayapi.missing-token`,
   * `leyyo.sms.gatewayapi.invalid-region`.
   */
  protected open(): Promise<HttpClient> {
    const { token, region, baseUrl, callTimeoutMs } = this.resolved();
    if (!token || token.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.gatewayapi.missing-token',
        'A GatewayAPI connection needs an API token of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'GatewayAPI authenticates every call by an API token of the account, sent as Authorization: Token <token>; a token works only on the platform (gatewayapi.com or gatewayapi.eu) it was made on.',
          fix: 'Give SMS_GATEWAYAPI_TOKEN, an API token made under API keys of the GatewayAPI dashboard (app.gatewayapi.com or app.gatewayapi.eu).',
        },
      );
    }
    const platform = region ?? 'global';
    if (!REGIONS.includes(platform)) {
      throw new DeveloperError(
        'leyyo.sms.gatewayapi.invalid-region',
        'The region of a GatewayAPI connection is global or eu',
        {
          connection: this.name,
          driver: this.tech,
          region: platform,
          hint: 'The region picks the platform of the account: global is messaging.gatewayapi.com, eu messaging.gatewayapi.eu.',
          fix: 'Give SMS_GATEWAYAPI_REGION=global or eu (the platform the account and its token were made on).',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'gatewayapi',
        baseUrl: baseUrl ?? SMS_GATEWAYAPI_BASE_URLS[platform],
        // A third party: no correlation id, no baggage; only its own token.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        // The `Token` scheme, which HttpClient does not write itself.
        signer: () => ({ authorization: `Token ${token}` }),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const sender = this._check(wire);
    const { body } = await native.post<GatewayapiAnswer | undefined>(
      'mobile/multi',
      { messages: wire.to.map((to) => this._messageOf(wire, sender, to)) },
      { headers: { Accept: 'application/json' }, signal, retry: false },
    );
    const answered = body?.responses;
    if (!Array.isArray(answered) || answered.length === 0) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const responses = answered as readonly GatewayapiResponse[];
    const results = wire.to.map((to, i) => this._resultOf(to, this._responseFor(responses, to, i)));
    if (results.every((r) => !r.isAccepted)) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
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
    const body = this._parsedOf(e.sensitive['body']);
    const code = this._codeOf(body);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    if (this._invalidFieldsOf(body).includes('recipient')) {
      // A validation error of a recipient: not a phone number GatewayAPI takes.
      return SmsInvalidNumberError;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * The reason of a failed call: GatewayAPI's code (`0x0216`), else the first invalid field of a
   * validation error (`recipient`, `sender`).
   */
  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const body = this._parsedOf(e.sensitive['body']);
    return this._codeOf(body) ?? this._invalidFieldsOf(body)[0];
  }

  /**
   * What the API cannot take, refused before the call; answers the sender.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): string {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The Mobile Messaging API sends a text; it has no templates.
      refuse('template');
    }
    // Counted in code points, as the API counts them.
    if (Array.from(wire.text ?? '').length > SMS_GATEWAYAPI_MAX_TEXT) {
      refuse('text');
    }
    if (wire.sendAt !== undefined) {
      // The Mobile Messaging API has no send time (the legacy `sendtime` is gone).
      refuse('send-at');
    }
    if (wire.validityMs !== undefined && wire.validityMs > MAX_VALIDITY_MS) {
      refuse('validity');
    }
    if (wire.to.length > SMS_GATEWAYAPI_MAX_RECIPIENTS) {
      refuse('to');
    }
    // `sender` is required: 3 to 11 letters and digits, or up to 15 digits.
    const sender = wire.from === undefined ? undefined : this._senderOf(wire.from);
    return sender !== undefined && sender.length >= MIN_SENDER ? sender : refuse('from');
  }

  /** The sender as the API takes it: a number's digits, else the text as it is. */
  private _senderOf(from: WireSender): string {
    return from.kind === 'alphanumeric' ? from.value : from.value.replace(/\D/g, '');
  }

  /** The message of one recipient: the sender, the number, the text, the reference, the validity. */
  private _messageOf(wire: WireSms, sender: string, to: string): Record<string, unknown> {
    const { reference, validityMs } = wire;
    return {
      sender,
      // An MSISDN as an integer: the digits of E.164 (at most 15, a safe integer).
      recipient: Number(this._digitsOf(to)),
      message: wire.text ?? '',
      ...(reference === undefined ? {} : { reference }),
      ...(validityMs === undefined
        ? {}
        : { expiration: `PT${String(Math.max(Math.ceil(validityMs / 1000), 1))}S` }),
    };
  }

  /**
   * The answered message of a recipient: by its number, else the one at its position when that
   * one names no recipient.
   */
  private _responseFor(
    responses: readonly GatewayapiResponse[],
    to: string,
    index: number,
  ): GatewayapiResponse | undefined {
    const digits = this._digitsOf(to);
    const at = responses[index];
    return (
      responses.find((r) => this._textOf(r.recipient) === digits) ??
      (at?.recipient === undefined ? at : undefined)
    );
  }

  /** The result of one recipient: its `msg_id`, else refused as not answered. */
  private _resultOf(to: string, response: GatewayapiResponse | undefined): SmsRecipientResult {
    const id = this._textOf(response?.msg_id);
    if (id === undefined) {
      return { to, isAccepted: false, reason: 'not-answered' };
    }
    return { to, isAccepted: true, messageId: id };
  }

  /** The code of an error answer in the legacy form (`{ code: '0x0213', message }`), upper-cased. */
  private _codeOf(body: unknown): string | undefined {
    if (typeof body !== 'object' || body === null || !('code' in body)) {
      return undefined;
    }
    const code = this._textOf(body.code);
    return code !== undefined && /^0x[0-9a-f]+$/i.test(code)
      ? `0x${code.slice(2).toUpperCase()}`
      : undefined;
  }

  /**
   * The invalid fields of a validation error (`422`, `{ detail: [{ loc, msg, type }] }`): the last
   * name of each `loc` (`['body', 'messages', 0, 'recipient']` -> `recipient`).
   */
  private _invalidFieldsOf(body: unknown): readonly string[] {
    if (typeof body !== 'object' || body === null || !('detail' in body)) {
      return [];
    }
    const { detail } = body;
    if (!Array.isArray(detail)) {
      return [];
    }
    return detail.flatMap((d: unknown): string[] => {
      const loc = typeof d === 'object' && d !== null && 'loc' in d ? d.loc : undefined;
      if (!Array.isArray(loc)) {
        return [];
      }
      const names = loc.filter((l): l is string => typeof l === 'string');
      const last = names[names.length - 1];
      return last === undefined ? [] : [last];
    });
  }

  /** The report of a status event's `event`: its recipient, status, reason and time. */
  private _reportOf(messageId: string, fields: Readonly<Record<string, unknown>>): SmsReport {
    const providerStatus = this._textOf(fields['status']) ?? '';
    const status = GATEWAYAPI_STATUSES[providerStatus] ?? 'unknown';
    const to = this._textOf(fields['recipient']);
    const at = this._textOf(fields['status_at']);
    const done = at === undefined ? Number.NaN : Date.parse(at);
    const reason = this._reasonOf(fields['error']) ?? (providerStatus || undefined);
    return {
      messageId,
      ...(to === undefined ? {} : { to: `+${this._digitsOf(to)}` }),
      status,
      providerStatus,
      ...(ON_THE_WAY.includes(status) || reason === undefined ? {} : { reason }),
      ...(Number.isFinite(done) ? { at: new Date(done).toISOString() } : {}),
    };
  }

  /** The reason of a status event's `error` (`{ hex_code, details }`): its code, else its text. */
  private _reasonOf(error: unknown): string | undefined {
    if (typeof error !== 'object' || error === null) {
      return undefined;
    }
    const fields = error as Readonly<Record<string, unknown>>;
    return this._textOf(fields['hex_code']) ?? this._textOf(fields['details']);
  }

  /**
   * Checks the signature of a webhook event.
   * @throws {SmsReportSignatureError} for one that cannot be verified; {DeveloperError}
   * `leyyo.sms.gatewayapi.no-report-secret`.
   */
  private _checkSignature(wire: WireReport): void {
    const { reportSecret } = this.resolved();
    if (reportSecret === undefined || reportSecret === '') {
      throw new DeveloperError(
        'leyyo.sms.gatewayapi.no-report-secret',
        'GatewayAPI webhooks need the secret key of the webhook',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'GatewayAPI signs every webhook event with the secret key set on the webhook (HMAC-SHA256 of the body); it is needed to check them.',
          fix: 'Set a secret key on the webhook in the GatewayAPI dashboard and give the same value as SMS_GATEWAYAPI_REPORT_SECRET.',
        },
      );
    }
    const header = wire.headers['signature'];
    if (header === undefined) {
      throw this.refuseReport('no Signature header');
    }
    const expected = webhookHmac.hmac('sha256', reportSecret, wire.bytes, 'hex');
    // `v1=<hex>`; a list of versions is taken too, any `v1` entry may match.
    const given = header
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.startsWith('v1='))
      .map((s) => s.slice(3).toLowerCase());
    if (!given.some((g) => webhookHmac.isEqual(expected, g))) {
      throw this.refuseReport('Signature does not match');
    }
  }

  /** The JSON of a text or bytes body; anything else as it is, a text that is no JSON as it is. */
  private _parsedOf(answer: unknown): unknown {
    const text =
      answer instanceof Uint8Array
        ? new TextDecoder().decode(answer)
        : typeof answer === 'string'
          ? answer
          : undefined;
    if (text === undefined) {
      return answer;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }

  /** The digits of a number (`+44 7700...`, `447700...`). */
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
