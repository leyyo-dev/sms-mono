import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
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
  type SignableRequest,
} from '@leyyo/http';
import { createHmac, randomBytes } from 'node:crypto';
import {
  SMS_SMSGLOBAL_BASE_URL,
  SmsSmsglobalConfig,
  type SmsSmsglobalOptions,
} from './config/smsglobal.config.ts';

/** The setup of `SmsSmsglobal`: `.configure(...)`, `.attach()`. */
export class SmsSmsglobalSetup extends SmsSetup<SmsSmsglobal, SmsSmsglobalOptions> {}

/** An alphanumeric `origin` SMSGlobal takes: 3 to 11 letters and digits. */
const ALPHANUMERIC_ORIGIN = /^[A-Za-z0-9]{3,11}$/;

/** A numeric `origin` SMSGlobal takes: 3 to 15 digits. */
const NUMBER = /^\d{3,15}$/;

/**
 * The `errorCode` values of a refused part of the answer (`SmsOutgoingResponse`), the public
 * reasons SMSGlobal names.
 */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  '88': SmsQuotaError, // no credit
  '102': SmsInvalidNumberError, // an invalid number
  '103': SmsInvalidNumberError, // an invalid number
  '104': SmsRejectedError, // the recipient opted out
  '1058': SmsQuotaError, // the account's message limit is reached
  '1059': SmsRejectedError, // the destination country is not enabled
};

/** The HTTP statuses of SMSGlobal that say more than `classOfStatus`. */
const STATUSES: Readonly<Record<number, SmsErrorClass>> = {
  402: SmsQuotaError, // the account is out of credits
};

/**
 * The status of a post-back, by SMSGlobal's status in lower case without signs (`Delivered`,
 * and the values of the status filter of `GET /v2/sms`).
 */
const REPORT_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  delivered: 'delivered',
  sent: 'sent',
  scheduled: 'queued',
  queued: 'queued',
  processing: 'queued',
  undelivered: 'failed',
  undeliverable: 'failed',
  failed: 'failed',
  expired: 'expired',
  rejected: 'rejected',
  nocredits: 'rejected',
  invalidnumber: 'rejected',
  accountlimitreached: 'rejected',
  countrynotenabled: 'rejected',
};

/** A part of the answer of `POST /v2/sms` (`SmsOutgoingResponse`). */
interface SmsglobalPart {
  readonly id?: unknown;
  readonly outgoing_id?: unknown;
  readonly destination?: unknown;
  readonly status?: unknown;
  readonly errorCode?: unknown;
}

/** The answer of `POST /v2/sms` (`SmsOutsResponse`). */
interface SmsglobalAnswer {
  readonly messages?: unknown;
}

/**
 * SMSGlobal over its REST API (`POST /v2/sms`), through `HttpClient` of `@leyyo/http`, without
 * SMSGlobal's SDKs: every request is signed by the client's `signer` (`Authorization: MAC id,
 * ts, nonce, mac`, the base64 HMAC-SHA256 of the timestamp, the nonce, the method, the URI, the
 * host and the port, keyed by the API secret). `SmsSmsglobal.configure(SMS_SMSGLOBAL_CONFIG)`
 * reads `SMS_SMSGLOBAL_*`, `.configure({ apiKey, apiSecret })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * A send is one call with a message per recipient in `messages`; SMSGlobal answers its parts with
 * their ids and, for a refused one, its `errorCode`. Templates are refused, the reference and
 * tags dropped.
 */
export class SmsSmsglobal extends SmsBase<HttpClient, SmsSmsglobalOptions> {
  /** The setup of an SMSGlobal connection; `main` without a name. */
  static create(name?: string): SmsSmsglobalSetup {
    return new SmsSmsglobalSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsglobal(n, settings, hooks),
      SmsSmsglobalConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmsglobalOptions, SmsSmsglobalOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsglobal', name, settings, undefined, hooks);
  }

  /**
   * A delivery report: SMSGlobal calls the `notifyUrl` of the message with `id` (the part),
   * `outgoing_id`, `status` and `update_time`, in the query by default, or as a form or JSON body
   * (the `form+` and `json+` prefixes of the address), checked by the secret of that address
   * (`reportSecret`, the query parameter `secret`), since SMSGlobal signs no post-back. The
   * `messageId` is `outgoing_id`, the `messageId` of the result of a send.
   * @see https://www.smsglobal.com/rest-api/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const query = new URL(wire.url ?? '', 'http://report.invalid').searchParams;
    const body = this._reportBodyOf(wire);
    const field = (key: string): string | undefined => {
      const value = query.get(key) ?? body[key];
      const text = typeof value === 'number' ? String(value) : value;
      return typeof text !== 'string' || text === '' ? undefined : text;
    };
    const messageId = field('outgoing_id') ?? field('id');
    if (messageId === undefined) {
      throw this.refuseReport('a report without outgoing_id');
    }
    const providerStatus = field('status') ?? '';
    const key = providerStatus.toLowerCase().replace(/[^a-z]/g, '');
    const at = this._reportTimeOf(field('update_time') ?? field('updated_time'));
    return [
      {
        messageId,
        status: REPORT_STATUSES[key] ?? 'unknown',
        providerStatus,
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; SMSGlobal's own is `https`.
   */
  protected override transportOf(options: SmsSmsglobalOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; nothing is called.
   * @throws {DeveloperError} `leyyo.sms.smsglobal.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, apiSecret, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || !apiSecret) {
      throw new DeveloperError(
        'leyyo.sms.smsglobal.missing-credentials',
        'An SMSGlobal connection needs the API key and the API secret',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMSGlobal signs every request of its REST API with the key and the secret made in MXT (Tools, API keys).',
          fix: 'Give SMS_SMSGLOBAL_API_KEY and SMS_SMSGLOBAL_API_SECRET.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsglobal',
        baseUrl: baseUrl ?? SMS_SMSGLOBAL_BASE_URL,
        // A third party: no correlation id, no baggage; only its own signature.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: (request) => this._sign(request),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** `GET /v2/user/credit-balance`: free, and checks the key and the secret. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await native.get('v2/user/credit-balance', { signal, retry: false });
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const origin = this._check(wire);
    const { body } = await native.post<SmsglobalAnswer | undefined>(
      'v2/sms',
      { messages: wire.to.map((to) => this._messageOf(to, wire, origin)) },
      { signal, retry: false },
    );
    const answered = body?.messages;
    if (!Array.isArray(answered) || answered.length === 0) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const parts = answered.filter((p): p is SmsglobalPart => typeof p === 'object' && p !== null);
    const results = wire.to.map((to, i) => this._resultOf(to, wire, this._partsFor(parts, to, i)));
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
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    return STATUSES[status] ?? this.classOfStatus(status);
  }

  /**
   * The `Authorization` header of SMSGlobal's MAC scheme: the base64 HMAC-SHA256, keyed by the
   * API secret, of the timestamp, the nonce, the method, the URI (path and query), the host, the
   * port and an empty extra, each followed by a line feed.
   * @see https://www.smsglobal.com/rest-api/
   */
  private _sign(request: SignableRequest): Readonly<Record<string, string>> {
    const { apiKey, apiSecret } = this.resolved();
    const url = new URL(request.url);
    const ts = String(Math.floor(Date.now() / 1000));
    // 32 characters, SMSGlobal's longest nonce.
    const nonce = randomBytes(16).toString('hex');
    const port = url.port !== '' ? url.port : url.protocol === 'http:' ? '80' : '443';
    const signed = [
      ts,
      nonce,
      request.method.toUpperCase(),
      `${url.pathname}${url.search}`,
      url.hostname,
      port,
      '',
    ];
    const mac = createHmac('sha256', apiSecret)
      .update(`${signed.join('\n')}\n`)
      .digest('base64');
    return { Authorization: `MAC id="${apiKey}", ts="${ts}", nonce="${nonce}", mac="${mac}"` };
  }

  /**
   * What the API cannot take, refused before the call; answers the `origin`.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): string | undefined {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The REST API sends a text; SMSGlobal keeps no templates for it.
      refuse('template');
    }
    const origin = this._originOf(wire.from);
    if (wire.from !== undefined && origin === undefined) {
      refuse('from');
    }
    return origin;
  }

  /** The `origin` of a sender: letters and digits, or the digits of a number; none for another. */
  private _originOf(from: WireSender | undefined): string | undefined {
    if (from === undefined) {
      return undefined;
    }
    if (from.kind === 'alphanumeric') {
      return ALPHANUMERIC_ORIGIN.test(from.value) ? from.value : undefined;
    }
    const digits = from.value.replace(/^\+/, '');
    return NUMBER.test(digits) ? digits : undefined;
  }

  /** The message of one recipient in `messages`. */
  private _messageOf(
    to: string,
    wire: WireSms,
    origin: string | undefined,
  ): Record<string, unknown> {
    const { notifyUrl } = this.resolved();
    const { sendAt, validityMs } = wire;
    return {
      destination: to.replace(/^\+/, ''),
      message: wire.text ?? '',
      ...(origin === undefined ? {} : { origin }),
      ...(sendAt === undefined ? {} : { scheduledDateTime: this._timeOf(sendAt) }),
      ...(validityMs === undefined
        ? {}
        : {
            expiryDateTime: this._timeOf(new Date((sendAt?.getTime() ?? Date.now()) + validityMs)),
          }),
      ...(notifyUrl === undefined || notifyUrl === '' ? {} : { notifyUrl }),
    };
  }

  /** A time in UTC as SMSGlobal writes it, `2026-12-18 10:30:00`. */
  private _timeOf(at: Date): string {
    return at.toISOString().slice(0, 19).replace('T', ' ');
  }

  /**
   * The parts of one recipient: those whose `destination` has its digits; the one at its place
   * when the answer names no destination.
   */
  private _partsFor(
    parts: readonly SmsglobalPart[],
    to: string,
    index: number,
  ): readonly SmsglobalPart[] {
    const digits = to.replace(/^\+/, '');
    const named = parts.filter(
      (p) => typeof p.destination === 'string' && p.destination.replace(/\D/g, '') === digits,
    );
    if (named.length > 0) {
      return named;
    }
    const placed = parts[index];
    return placed !== undefined && placed.destination === undefined ? [placed] : [];
  }

  /**
   * The result of one recipient: refused with the `errorCode` of a refused part, else accepted
   * with its `outgoing_id` and the parts the base counted.
   */
  private _resultOf(
    to: string,
    wire: WireSms,
    parts: readonly SmsglobalPart[],
  ): SmsRecipientResult {
    if (parts.length === 0) {
      return { to, isAccepted: false, reason: 'not-answered' };
    }
    const refused = parts.find((p) => p.errorCode !== undefined && p.errorCode !== null);
    if (refused !== undefined) {
      return { to, isAccepted: false, reason: this._textOf(refused.errorCode) ?? 'refused' };
    }
    const [first] = parts;
    const id = this._textOf(first?.outgoing_id) ?? this._textOf(first?.id);
    const segments = wire.counted?.segments;
    return {
      to,
      isAccepted: true,
      ...(id === undefined ? {} : { messageId: id }),
      ...(segments === undefined ? {} : { segments }),
    };
  }

  /** A number or a non-empty string as text. */
  private _textOf(value: unknown): string | undefined {
    if (typeof value === 'number') {
      return String(value);
    }
    return typeof value === 'string' && value !== '' ? value : undefined;
  }

  /** The body of a post-back: a JSON object, a form, or nothing (the query carries it). */
  private _reportBodyOf(wire: WireReport): Readonly<Record<string, unknown>> {
    const body = wire.body.trim();
    if (body === '') {
      return {};
    }
    return body.startsWith('{') ? this.reportJsonOf(wire) : this.reportFormOf(wire);
  }

  /** `update_time` of a post-back in ISO 8601; none when unread. */
  private _reportTimeOf(time: string | undefined): string | undefined {
    if (time === undefined) {
      return undefined;
    }
    const at = new Date(time);
    return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
  }
}
