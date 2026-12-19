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
  OidcAnswerError,
  oidcClientCredentials,
  OidcTokenRefusedError,
} from '@leyyo/http';
import {
  SMS_BANDWIDTH_BASE_URL,
  SMS_BANDWIDTH_TOKEN_URL,
  SmsBandwidthConfig,
  type SmsBandwidthOptions,
} from './config/bandwidth.config.ts';

/** The setup of `SmsBandwidth`: `.configure(...)`, `.attach()`. */
export class SmsBandwidthSetup extends SmsSetup<SmsBandwidth, SmsBandwidthOptions> {}

/** The longest `text` of a message, in characters. */
export const SMS_BANDWIDTH_MAX_TEXT = 2048;

/** The longest `tag`, which carries the `reference`, in characters. */
const MAX_TAG = 1024;

/** The status callbacks of an outbound message and the status each one reports. */
const BANDWIDTH_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  'message-sending': 'queued',
  'message-sent': 'sent',
  'message-delivered': 'delivered',
  'message-failed': 'failed',
};

/** The `errorCode` values of `message-failed` that say the message expired before delivery. */
const EXPIRED_CODES: readonly string[] = [
  '4360', // message-not-sent-expiration-date-passed
  '4794', // destination-expired
];

/** Bandwidth's error `type` values (of a 4xx answer) that say more than the status. */
const TYPES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  unauthorized: SmsAuthenticationError, // 401: no access to the account
  forbidden: SmsAuthenticationError, // 403: no access to the Messaging API
  'max-message-queue-size-exceeded': SmsQuotaError, // 429: the rate limit or the queue is full
  'unsupported-content-type': SmsProviderError, // 415: the driver's own mistake
};

/** The answer of `POST .../messages` (202): the message. */
interface BandwidthAnswer {
  readonly id?: unknown;
  readonly segmentCount?: unknown;
}

/** An error answer: `{ type, description, fieldErrors: [{ fieldName, description }] }`. */
interface BandwidthError {
  readonly type?: unknown;
  readonly fieldErrors?: unknown;
}

/**
 * Bandwidth over its Messaging API v2 (`POST /api/v2/users/{accountId}/messages`), through
 * `HttpClient` of `@leyyo/http`, without the SDK: a JSON body, the OAuth 2.0 token of the
 * account's client credentials as a Bearer token. `SmsBandwidth.configure(SMS_BANDWIDTH_CONFIG)`
 * reads `SMS_BANDWIDTH_*`, `.configure({ clientId, clientSecret, accountId, applicationId })` takes
 * the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * Several numbers in one `to` make a group message, so a message to several goes as one call per
 * recipient (`deliverEach`). Templates and schedules are refused, tags dropped, the reference sent
 * as `tag`. Opening makes no call.
 */
export class SmsBandwidth extends SmsBase<HttpClient, SmsBandwidthOptions> {
  /**
   * The signs an alphanumeric sender id may hold beyond letters, digits and spaces: Bandwidth
   * takes `-`, `+`, `_` and `&`.
   */
  override readonly senderChars: readonly string[] = ['-', '+', '_', '&'];

  /** The setup of a Bandwidth connection; `main` without a name. */
  static create(name?: string): SmsBandwidthSetup {
    return new SmsBandwidthSetup(
      name,
      (settings, n, _library, hooks) => new SmsBandwidth(n, settings, hooks),
      SmsBandwidthConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsBandwidthOptions, SmsBandwidthOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('bandwidth', name, settings, undefined, hooks);
  }

  /**
   * The status callbacks of the application (a JSON array of events), checked by the secret of
   * the callback address (`reportSecret`, the query parameter `secret`). One report per
   * `message-sending`, `message-sent`, `message-delivered` and `message-failed` event; other
   * events (incoming messages, RBM reads) give none.
   * @see https://dev.bandwidth.com/docs/messaging/webhooks/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    let parsed: unknown;
    try {
      parsed = JSON.parse(wire.body);
    } catch {
      throw this.refuseReport('a body that is no JSON');
    }
    const events = Array.isArray(parsed) ? (parsed as unknown[]) : [parsed];
    if (events.some((i) => typeof i !== 'object' || i === null)) {
      throw this.refuseReport('a body that is no JSON array of events');
    }
    return (events as Record<string, unknown>[]).flatMap((i) => this._reportOf(i));
  }

  /**
   * The addresses the driver calls, for the transport policy of `@leyyo/core` (common-1660):
   * those given in the options; the default ones are the provider's `https` addresses.
   */
  protected override transportOf(options: SmsBandwidthOptions): readonly SmsTransport[] {
    return [
      ...(options.baseUrl === undefined ? [] : [{ address: options.baseUrl }]),
      ...(options.tokenUrl === undefined ? [] : [{ address: options.tokenUrl }]),
    ];
  }

  /**
   * Creates the client; makes no call. The token is taken on the first send.
   * @throws {DeveloperError} `leyyo.sms.bandwidth.missing-credentials`,
   * `leyyo.sms.bandwidth.missing-application`.
   */
  protected open(): Promise<HttpClient> {
    const { clientId, clientSecret, accountId, applicationId, baseUrl, tokenUrl, callTimeoutMs } =
      this.resolved();
    if (!clientId || !clientSecret) {
      throw new DeveloperError(
        'leyyo.sms.bandwidth.missing-credentials',
        'A Bandwidth connection needs the client id and secret of OAuth 2.0 client credentials',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Bandwidth takes only OAuth 2.0 client credentials since 2026-12-02; the username and password of an API user no longer authenticate.',
          fix: 'Give SMS_BANDWIDTH_CLIENT_ID and SMS_BANDWIDTH_CLIENT_SECRET, created in the Bandwidth App (Account, Credentials).',
        },
      );
    }
    if (!accountId || !applicationId) {
      throw new DeveloperError(
        'leyyo.sms.bandwidth.missing-application',
        'A Bandwidth connection needs the account id and the messaging application id',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The account id is part of the address of the Messaging API, and every message names the messaging application whose callback address gets its events.',
          fix: 'Give SMS_BANDWIDTH_ACCOUNT_ID and SMS_BANDWIDTH_APPLICATION_ID of the Bandwidth App.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'bandwidth',
        baseUrl: baseUrl ?? SMS_BANDWIDTH_BASE_URL,
        // A third party: no correlation id, no baggage; only its own token.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider: oidcClientCredentials({
          tokenUrl: tokenUrl ?? SMS_BANDWIDTH_TOKEN_URL,
          clientId,
          clientSecret,
        }),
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
    this._check(wire);
    const path = `api/v2/users/${encodeURIComponent(this.resolved().accountId)}/messages`;
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post<BandwidthAnswer | undefined>(
        path,
        this._bodyOf(wire, to),
        { signal: each, retry: false },
      );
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
    // The token endpoint refused the client credentials, or answered no token.
    if (e instanceof OidcTokenRefusedError) {
      return SmsAuthenticationError;
    }
    if (e instanceof OidcAnswerError) {
      return SmsProviderError;
    }
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const answer = this._errorOf(e);
    if (answer?.type === 'request-validation') {
      // A 400 that names the recipient is a number Bandwidth cannot take.
      return this._isToField(answer.fieldErrors) ? SmsInvalidNumberError : SmsRejectedError;
    }
    const byType = typeof answer?.type === 'string' ? TYPES[answer.type] : undefined;
    if (byType !== undefined) {
      return byType;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The `type` of an error answer, the `reason` of its error. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const type = e instanceof BaseError ? this._errorOf(e)?.type : undefined;
    return typeof type === 'string' && type !== '' ? type : undefined;
  }

  /**
   * What the Messaging API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The Messaging API sends a text; it has no templates.
      refuse('template');
    }
    if (wire.from === undefined) {
      // `from` is required: a Bandwidth number or an alphanumeric sender id.
      refuse('from');
    }
    if (wire.sendAt !== undefined) {
      // The Messaging API has no send time.
      refuse('send-at');
    }
    if ((wire.text ?? '').length > SMS_BANDWIDTH_MAX_TEXT) {
      refuse('text');
    }
    if (wire.reference !== undefined && wire.reference.length > MAX_TAG) {
      refuse('reference');
    }
  }

  /** The body of one recipient: the application, `to`, `from`, `text` and the optional fields. */
  private _bodyOf(wire: WireSms, to: string): Record<string, unknown> {
    const { applicationId, priority } = this.resolved();
    const fields: Record<string, unknown> = {
      applicationId,
      to: [to],
      from: wire.from?.value,
      text: wire.text,
      tag: wire.reference,
      priority,
      expiration:
        wire.validityMs === undefined
          ? undefined
          : new Date(Date.now() + wire.validityMs).toISOString(),
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /**
   * The result of one recipient: `id` and `segmentCount` of the answer.
   * @throws {SmsProviderError} for an answer without an id.
   */
  private _resultOf(to: string, body: BandwidthAnswer | undefined): SmsRecipientResult {
    const id = body?.id;
    if (typeof id !== 'string' || id === '') {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    const segments = Number(body?.segmentCount);
    return {
      to,
      isAccepted: true,
      messageId: id,
      ...(Number.isInteger(segments) && segments > 0 ? { segments } : {}),
    };
  }

  /** The report of one event of a callback; none for an event that is no status of a send. */
  private _reportOf(event: Readonly<Record<string, unknown>>): SmsReport[] {
    const type = typeof event['type'] === 'string' ? event['type'] : '';
    const mapped = BANDWIDTH_STATUSES[type];
    const messageId = this._messageIdOf(event['message']);
    if (mapped === undefined || messageId === undefined) {
      return [];
    }
    const failure = mapped === 'failed' ? this._codeOf(event['errorCode']) : undefined;
    const to = event['to'];
    const at = this._timeOf(event['time']);
    return [
      {
        messageId,
        ...(typeof to === 'string' && to.startsWith('+') ? { to } : {}),
        status: failure !== undefined && EXPIRED_CODES.includes(failure) ? 'expired' : mapped,
        providerStatus: type,
        ...(failure === undefined ? {} : { reason: failure }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /** `message.id` of an event; `undefined` for none. */
  private _messageIdOf(message: unknown): string | undefined {
    const id =
      typeof message === 'object' && message !== null && 'id' in message ? message.id : undefined;
    return typeof id === 'string' && id !== '' ? id : undefined;
  }

  /** `errorCode` of a `message-failed` event as text; `undefined` for none. */
  private _codeOf(code: unknown): string | undefined {
    return typeof code === 'number' || typeof code === 'string' ? String(code) : undefined;
  }

  /** The error answer in an error of the client; `undefined` for none. */
  private _errorOf(e: BaseError): BandwidthError | undefined {
    const body = e.sensitive['body'];
    return typeof body === 'object' && body !== null ? body : undefined;
  }

  /** Whether `fieldErrors` names the recipient (`to`). */
  private _isToField(fieldErrors: unknown): boolean {
    return (
      Array.isArray(fieldErrors) &&
      (fieldErrors as unknown[]).some(
        (i) => typeof i === 'object' && i !== null && 'fieldName' in i && i.fieldName === 'to',
      )
    );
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
