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
import {
  SMS_WEBSMS_BASE_URL,
  SmsWebsmsConfig,
  type SmsWebsmsOptions,
} from './config/websms.config.ts';

/** The setup of `SmsWebsms`: `.configure(...)`, `.attach()`. */
export class SmsWebsmsSetup extends SmsSetup<SmsWebsms, SmsWebsmsOptions> {}

/** The most recipients of one request (`recipientAddressList`). */
export const SMS_WEBSMS_MAX_RECIPIENTS = 1000;

/**
 * The body the application answers a delivery report with (JSON): websms posts a notification
 * again for the lifetime of its message until it gets `statusCode` 2000.
 */
export const SMS_WEBSMS_REPORT_ANSWER: Readonly<{ statusCode: number; statusMessage: string }> =
  Object.freeze({ statusCode: 2000, statusMessage: 'ok' });

/** The shortest `validityPeriode`: one minute. */
const MIN_VALIDITY_MS = 60_000;

/** The longest `validityPeriode`: three days. */
const MAX_VALIDITY_MS = 3 * 24 * 60 * 60_000;

/** The status codes of an accepted request: sent (2000) or queued (2001). */
const ACCEPTED: readonly number[] = [2000, 2001];

/** The statuses of websms's delivery reports (`deliveryReportMessageStatus`). */
const WEBSMS_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  accepted: 'sent',
  delivered: 'delivered',
  undelivered: 'failed',
  deleted: 'failed',
  expired: 'expired',
  rejected: 'rejected',
};

/** The statuses of a report that went well, which carry no reason. */
const WELL: readonly SmsReportStatus[] = ['sent', 'delivered'];

/**
 * websms's `statusCode` values (in the body of a `200`, or of an error answer) that say more than
 * the HTTP status.
 */
const CODES: Readonly<Partial<Record<number, SmsErrorClass>>> = {
  4001: SmsAuthenticationError, // INVALID_CREDENTIALS: an inactive account or customer
  4002: SmsInvalidNumberError, // INVALID_RECIPIENT: a recipient of a wrong form or an invalid MSISDN
  4003: SmsAuthenticationError, // INVALID_SENDER: a sender or sender type the account may not use
  4004: SmsRejectedError, // INVALID_MESSAGE_TYPE
  4008: SmsRejectedError, // INVALID_MESSAGE_ID: the clientMessageId
  4009: SmsRejectedError, // INVALID_TEXT: the messageContent
  4013: SmsQuotaError, // MSG_LIMIT_EXCEEDED: the message limit of the account
  4014: SmsAuthenticationError, // UNAUTHORIZED_IP: the caller's IP is not allowed
  4015: SmsRejectedError, // INVALID_MESSAGE_PRIORITY
  4016: SmsRejectedError, // INVALID_COD_RETURNADDRES: the notificationCallbackUrl
  4019: SmsRejectedError, // PARAMETER_MISSING
  4021: SmsAuthenticationError, // INVALID_ACCOUNT
  4022: SmsAuthenticationError, // ACCESS_DENIED: no access to the API
  4023: SmsQuotaError, // THROTTLING_SPAMMING_IP: the request limit of the IP
  4025: SmsQuotaError, // THROTTLING_TOO_MANY_RECIPIENTS: the transfer rate
  4026: SmsRejectedError, // MAX_SMS_PER_MESSAGE_EXCEEDED: too many parts
  4027: SmsRejectedError, // INVALID_MESSAGE_SEGMENT
  4029: SmsRejectedError, // RECIPIENTS_NOT_ALLOWED
  4031: SmsRejectedError, // RECIPIENTS_BLACKLISTED: every recipient
  4035: SmsAuthenticationError, // SMS_DISABLED: the account may not send SMS
  4040: SmsRejectedError, // INVALID_CONTENT_CATEGORY
  4041: SmsRejectedError, // INVALID_VALIDITY_PERIODE
  4042: SmsRejectedError, // RECIPIENTS_BLOCKED_BY_QUALITY_RATING: every recipient
  4043: SmsRejectedError, // RECIPIENTS_BLOCKED_BY_SPAMCHECK: every recipient
  5000: SmsProviderError, // INTERNAL_ERROR
  5003: SmsUnavailableError, // SERVICE_UNAVAILABLE
};

/** The answer of `POST /rest/smsmessaging/text`. */
interface WebsmsAnswer {
  readonly statusCode?: unknown;
  readonly statusMessage?: unknown;
  readonly transferId?: unknown;
  readonly clientMessageId?: unknown;
  readonly smsCount?: unknown;
}

/** An international number without its `+`, as websms writes it. */
const INTERNATIONAL = /^[1-9]\d{6,14}$/;

/**
 * websms (LINK Mobility Austria) over its REST API (`POST /rest/smsmessaging/text`), through
 * `HttpClient` of `@leyyo/http`, without the SDK: one request with every recipient, authenticated
 * with an access token (`Bearer`) or Basic of a websms user.
 * `SmsWebsms.configure(SMS_WEBSMS_CONFIG)` reads `SMS_WEBSMS_*`,
 * `.configure({ accessToken })` or `.configure({ username, password })` takes the options. The
 * application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * websms answers `200` with a `statusCode` for success and failure alike, one `transferId` for the
 * request and no result per recipient: a request is taken or refused whole. Templates and
 * schedules are refused, tags dropped. Opening makes no call.
 */
export class SmsWebsms extends SmsBase<HttpClient, SmsWebsmsOptions> {
  /** The setup of a websms connection; `main` without a name. */
  static create(name?: string): SmsWebsmsSetup {
    return new SmsWebsmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsWebsms(n, settings, hooks),
      SmsWebsmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsWebsmsOptions, SmsWebsmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('websms', name, settings, undefined, hooks);
  }

  /**
   * A delivery report (a JSON notification, `messageType` `deliveryReport`), checked by the secret
   * of its address (`reportSecret`, the query parameter `secret`), since websms signs no
   * notification. The `messageId` is `transferId` (the id of a send); another notification (an
   * incoming SMS) gives no report. The application answers it with `SMS_WEBSMS_REPORT_ANSWER`.
   * @see https://developer.linkmobility.eu/sms-api/receive-incoming-messages
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const item = this.reportJsonOf(wire);
    const transferId = item['transferId'];
    if (
      item['messageType'] !== 'deliveryReport' ||
      typeof transferId !== 'string' ||
      transferId === ''
    ) {
      return [];
    }
    const providerStatus =
      typeof item['deliveryReportMessageStatus'] === 'string'
        ? item['deliveryReportMessageStatus']
        : '';
    const status = WEBSMS_STATUSES[providerStatus] ?? 'unknown';
    const recipient = item['recipientAddress'];
    const at = this._timeOf(item['deliveredOn']) ?? this._timeOf(item['sentOn']);
    return [
      {
        messageId: transferId,
        ...(typeof recipient === 'string' && INTERNATIONAL.test(recipient)
          ? { to: `+${recipient}` }
          : {}),
        status,
        providerStatus,
        ...(WELL.includes(status) || providerStatus === '' ? {} : { reason: providerStatus }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsWebsmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.websms.missing-credentials`,
   * `leyyo.sms.websms.two-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { accessToken, username, password, baseUrl, callTimeoutMs } = this.resolved();
    const hasBasic = Boolean(username) || Boolean(password);
    if (accessToken && hasBasic) {
      throw new DeveloperError(
        'leyyo.sms.websms.two-credentials',
        'A websms connection takes an access token or a username and password, not both',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The access token goes as Authorization: Bearer, the user as Basic; one request carries one Authorization header, so the driver would have to guess which one is meant.',
          fix: 'Keep SMS_WEBSMS_ACCESS_TOKEN and unset SMS_WEBSMS_USERNAME and SMS_WEBSMS_PASSWORD, or the other way round.',
        },
      );
    }
    if (!accessToken && (!username || !password)) {
      throw new DeveloperError(
        'leyyo.sms.websms.missing-credentials',
        'A websms connection needs an access token, or the username and the password of a websms user',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The REST API of websms authenticates every request with an access token (Bearer), created in the web interface, or with Basic of a websms user.',
          fix: 'Give SMS_WEBSMS_ACCESS_TOKEN, or SMS_WEBSMS_USERNAME and SMS_WEBSMS_PASSWORD.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'websms',
        baseUrl: baseUrl ?? SMS_WEBSMS_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        ...(accessToken
          ? { tokenProvider: () => Promise.resolve(accessToken) }
          : { basicAuth: { user: username ?? '', password: password ?? '' } }),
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
    this._check(wire);
    const { body } = await native.post<WebsmsAnswer | undefined>(
      'rest/smsmessaging/text',
      this._requestOf(wire),
      { headers: { Accept: 'application/json' }, signal, retry: false },
    );
    const code = this._codeOf(body);
    if (code === undefined) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    if (!ACCEPTED.includes(code)) {
      // An error inside a 200: the request is refused whole.
      const cls = this._classOfCode(code);
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason: String(code) });
    }
    const transferId = body?.transferId;
    const count = Number(body?.smsCount);
    // `smsCount` counts the SMS of the whole request: the parts of a recipient only when alone.
    const segments = wire.to.length === 1 && Number.isInteger(count) && count > 0 ? count : 0;
    return {
      ...(typeof transferId === 'string' && transferId !== '' ? { batchId: transferId } : {}),
      results: wire.to.map((to) => ({
        to,
        isAccepted: true,
        ...(segments > 0 ? { segments } : {}),
      })),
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
    const code = this._codeOf(e.sensitive['body']);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The `statusCode` of an error answer, the `reason` of its error. */
  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const code = this._codeOf(e.sensitive['body']);
    return code === undefined ? undefined : String(code);
  }

  /**
   * What the text endpoint cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The REST API sends a text; it has no templates.
      refuse('template');
    }
    if (wire.sendAt !== undefined) {
      // `POST /rest/smsmessaging/text` has no send time.
      refuse('send-at');
    }
    if (wire.to.length > SMS_WEBSMS_MAX_RECIPIENTS) {
      refuse('to');
    }
    const { validityMs } = wire;
    if (
      validityMs !== undefined &&
      (validityMs < MIN_VALIDITY_MS || validityMs > MAX_VALIDITY_MS)
    ) {
      refuse('validity');
    }
  }

  /** The body of `POST /rest/smsmessaging/text`: one message to every recipient. */
  private _requestOf(wire: WireSms): Record<string, unknown> {
    const { contentCategory, notifyUrl, isTest } = this.resolved();
    const { from, validityMs, reference } = wire;
    return {
      recipientAddressList: wire.to.map((to) => to.slice(1)),
      messageContent: wire.text ?? '',
      ...(from === undefined ? {} : this._senderOf(from)),
      ...(reference === undefined ? {} : { clientMessageId: reference }),
      ...(validityMs === undefined ? {} : { validityPeriode: Math.ceil(validityMs / 1000) }),
      ...(contentCategory === undefined ? {} : { contentCategory }),
      ...(notifyUrl === undefined ? {} : { notificationCallbackUrl: notifyUrl }),
      ...(isTest === true ? { test: true } : {}),
    };
  }

  /** `senderAddress` and `senderAddressType` of a sender: a number without its `+`. */
  private _senderOf(from: WireSender): Record<string, string> {
    switch (from.kind) {
      case 'phone':
        return { senderAddress: from.value.replace(/^\+/, ''), senderAddressType: 'international' };
      case 'short-code':
        return { senderAddress: from.value, senderAddressType: 'shortcode' };
      case 'alphanumeric':
        return { senderAddress: from.value, senderAddressType: 'alphanumeric' };
    }
  }

  /** The class of a `statusCode`: a known one, else by its range (4xxx refused, else the provider). */
  private _classOfCode(code: number): SmsErrorClass {
    return CODES[code] ?? (code >= 4000 && code < 5000 ? SmsRejectedError : SmsProviderError);
  }

  /** The `statusCode` of an answer, as a number; `undefined` for none. */
  private _codeOf(body: unknown): number | undefined {
    if (typeof body !== 'object' || body === null || !('statusCode' in body)) {
      return undefined;
    }
    const value = body.statusCode;
    if (typeof value === 'number') {
      return Number.isInteger(value) ? value : undefined;
    }
    // The JSON example of the notification answer writes it as a string.
    return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : undefined;
  }

  /** A time of a report as ISO 8601 in UTC; `undefined` for none or one that cannot be read. */
  private _timeOf(value: unknown): string | undefined {
    if (typeof value !== 'string' || value === '') {
      return undefined;
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
}
