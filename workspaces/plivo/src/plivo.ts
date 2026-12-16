import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsSettings,
  type WireSms,
  type SmsReport,
  type SmsReportStatus,
  type WireReport,
  type SmsTransport,
} from '@leyyo/sms';
import { webhookHmac } from '@leyyo/webhook-signature';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { SMS_PLIVO_BASE_URL, SmsPlivoConfig, type SmsPlivoOptions } from './config/plivo.config.ts';

/** The statuses of Plivo's message status callbacks. */
const PLIVO_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  queued: 'queued',
  sent: 'sent',
  delivered: 'delivered',
  read: 'delivered',
  undelivered: 'failed',
  failed: 'failed',
  rejected: 'rejected',
};

/** The setup of `SmsPlivo`: `.configure(...)`, `.attach()`. */
export class SmsPlivoSetup extends SmsSetup<SmsPlivo, SmsPlivoOptions> {}

/** The answer of `POST .../Message/`: the ids of the messages, the numbers Plivo refused. */
interface PlivoAnswer {
  readonly message_uuid?: unknown;
  readonly invalid_number?: unknown;
}

/** The range of `message_expiry`, in seconds; 10,800 (3 hours) is Plivo's default. */
const MIN_EXPIRY_S = 5;
const MAX_EXPIRY_S = 10_799;
const DEFAULT_EXPIRY_S = 10_800;

/** The longest text: 1,600 GSM-7 characters, 737 other characters. */
const MAX_GSM_CHARS = 1600;
const MAX_UCS_CHARS = 737;

/** An Auth ID: letters and digits; it is a part of the URL. */
const AUTH_ID = /^[A-Za-z0-9]+$/;

/** The values of the options that Plivo takes from a list. */
const METHODS = ['GET', 'POST'];
const LOGS = ['true', 'false', 'content_only', 'number_only'];

/**
 * Plivo over its Message API (`POST /v1/Account/{auth_id}/Message/`), through `HttpClient` of
 * `@leyyo/http`, without the SDK: a JSON body, Basic authentication of the Auth ID and Auth Token.
 * `SmsPlivo.configure(SMS_PLIVO_CONFIG)` reads `SMS_PLIVO_*`, `.configure({ authId, authToken })`
 * takes the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * The API takes several recipients in one `dst` (joined with `<`), but does not say that its ids
 * follow their order, so a message to several goes as several calls (`deliverEach`). Templates and
 * scheduling are refused, references and tags dropped. Opening makes no call.
 */
export class SmsPlivo extends SmsBase<HttpClient, SmsPlivoOptions> {
  /** The setup of a Plivo connection; `main` without a name. */
  static create(name?: string): SmsPlivoSetup {
    return new SmsPlivoSetup(
      name,
      (settings, n, _library, hooks) => new SmsPlivo(n, settings, hooks),
      SmsPlivoConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsPlivoOptions, SmsPlivoOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('plivo', name, settings, undefined, hooks);
  }
  /**
   * A message status callback (a form body, or the query of a GET): `X-Plivo-Signature-V2` (or
   * `-Ma-V2`) is the base64 HMAC-SHA256, keyed with the Auth Token, of the address Plivo called
   * without its query (`statusUrl` of the options, else the address of the notification) followed
   * by `X-Plivo-Signature-V2-Nonce`; compared in constant time.
   * @see https://www.plivo.com/docs/messaging/concepts/signature-validation
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    const { authToken, statusUrl } = this.resolved();
    const called = statusUrl ?? wire.url;
    const nonce = wire.headers['x-plivo-signature-v2-nonce'];
    if (called === undefined) {
      throw new DeveloperError(
        'leyyo.sms.plivo.report-setup',
        'Plivo status callbacks need the callback address',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Plivo signs a callback over the address it called; it is needed to check it.',
          fix: 'Set SMS_PLIVO_STATUS_URL, or give the address of the notification.',
        },
      );
    }
    if (nonce === undefined) {
      throw this.refuseReport('no X-Plivo-Signature-V2-Nonce');
    }
    const url = new URL(called);
    const base = `${url.protocol}//${url.host}${url.pathname}`;
    const expected = webhookHmac.hmac('sha256', authToken, `${base}${nonce}`, 'base64');
    const given = [wire.headers['x-plivo-signature-v2'], wire.headers['x-plivo-signature-ma-v2']];
    if (!given.some((g) => webhookHmac.isEqual(expected, g))) {
      throw this.refuseReport('X-Plivo-Signature-V2 does not match');
    }
    const fields =
      wire.body.trim() === ''
        ? Object.fromEntries(new URL(wire.url ?? called).searchParams)
        : this.reportFormOf(wire);
    const messageId = fields['MessageUUID'];
    const providerStatus = fields['Status'] ?? '';
    if (messageId === undefined || messageId === '') {
      return [];
    }
    const to = fields['To'];
    const code = fields['ErrorCode'];
    return [
      {
        messageId,
        ...(to === undefined || to === '' ? {} : { to: to.startsWith('+') ? to : `+${to}` }),
        status: PLIVO_STATUSES[providerStatus] ?? 'unknown',
        providerStatus,
        ...(code === undefined || code === '' || code === '000' ? {} : { reason: code }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsPlivoOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.plivo.invalid-account`,
   * `leyyo.sms.plivo.missing-credentials`, `leyyo.sms.plivo.wrong-option`.
   */
  protected open(): Promise<HttpClient> {
    const { authId, authToken, statusMethod, log, baseUrl, callTimeoutMs } = this.resolved();
    if (!AUTH_ID.test(authId)) {
      throw new DeveloperError(
        'leyyo.sms.plivo.invalid-account',
        'The account of a Plivo connection is an Auth ID',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The Auth ID (letters and digits) is a part of the address of every call.',
          fix: 'Give the Auth ID of the Plivo console: SMS_PLIVO_AUTH_ID=MA...',
        },
      );
    }
    if (authToken === '') {
      throw new DeveloperError(
        'leyyo.sms.plivo.missing-credentials',
        'A Plivo connection needs the Auth Token',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Plivo takes Basic authentication of the Auth ID and the Auth Token.',
          fix: 'Give SMS_PLIVO_AUTH_TOKEN of the Plivo console.',
        },
      );
    }
    this._checkOption('statusMethod', statusMethod, METHODS);
    this._checkOption('log', log, LOGS);
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'plivo',
        baseUrl: baseUrl ?? SMS_PLIVO_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user: authId, password: authToken },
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
    const path = `v1/Account/${this.resolved().authId}/Message/`;
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post<PlivoAnswer | undefined>(path, this._bodyOf(wire, to), {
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
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    return this._classOfError(status, e.sensitive['body']) ?? this.classOfStatus(status);
  }

  /**
   * The class of Plivo's `error` text, which carries no code: an unknown account (404 on the
   * address of the Auth ID), a balance, the destination or the sender of a 400.
   */
  private _classOfError(status: number, body: unknown): SmsErrorClass | undefined {
    if (status === 404) {
      // The only resource of the address is the account of the Auth ID.
      return SmsAuthenticationError;
    }
    const error =
      typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
    if (typeof error !== 'string') {
      return undefined;
    }
    if (/insufficient|credit|balance/i.test(error)) {
      return SmsQuotaError;
    }
    if (/\bdst\b|destination/i.test(error)) {
      return SmsInvalidNumberError;
    }
    return /\bsrc\b|powerpack|sender/i.test(error) ? SmsAuthenticationError : undefined;
  }

  /**
   * An option that takes a value from a list.
   * @throws {DeveloperError} `leyyo.sms.plivo.wrong-option`.
   */
  private _checkOption(option: string, value: string | undefined, values: readonly string[]): void {
    if (value === undefined || values.includes(value)) {
      return;
    }
    throw new DeveloperError(
      'leyyo.sms.plivo.wrong-option',
      'An option of a Plivo connection has a value Plivo does not take',
      {
        connection: this.name,
        driver: this.tech,
        option,
        values: values.join(', '),
        hint: 'Plivo takes only the listed values of this option.',
        fix: 'Give one of the listed values, or leave the option out for Plivo’s default.',
      },
    );
  }

  /**
   * What the Message API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // Plivo's templates are WhatsApp's only.
      refuse('template');
    }
    if (wire.from === undefined && this.resolved().powerpackUuid === undefined) {
      refuse('from');
    }
    if (wire.sendAt !== undefined) {
      // The Message API sends at once.
      refuse('send-at');
    }
    const expiry = this._expiryOf(wire.validityMs);
    if (expiry !== undefined && (expiry < MIN_EXPIRY_S || expiry > DEFAULT_EXPIRY_S)) {
      refuse('validity');
    }
    if (wire.text !== undefined && wire.counted !== undefined) {
      const max = wire.counted.encoding === 'ucs-2' ? MAX_UCS_CHARS : MAX_GSM_CHARS;
      // GSM-7 has no surrogate pairs; another text counts UTF-16 units, as Plivo bills them.
      if (wire.text.length > max) {
        refuse('text');
      }
    }
  }

  /** `message_expiry` of a validity: seconds, rounded up. */
  private _expiryOf(validityMs: number | undefined): number | undefined {
    return validityMs === undefined ? undefined : Math.ceil(validityMs / 1000);
  }

  /**
   * The body of one recipient: `src` (or `powerpack_uuid` without a sender), `dst`, `text`,
   * `type` and the optional fields.
   */
  private _bodyOf(wire: WireSms, to: string): Record<string, unknown> {
    const { powerpackUuid, statusUrl, statusMethod, log, trackable } = this.resolved();
    const expiry = this._expiryOf(wire.validityMs);
    const fields: Record<string, unknown> = {
      ...(wire.from === undefined ? { powerpack_uuid: powerpackUuid } : { src: wire.from.value }),
      dst: to,
      text: wire.text,
      type: 'sms',
      url: statusUrl,
      method: statusMethod,
      log,
      trackable,
      // Plivo's default, 3 hours, is not sent: the documented range ends a second before it.
      message_expiry: expiry !== undefined && expiry <= MAX_EXPIRY_S ? expiry : undefined,
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /**
   * The result of one recipient: the first `message_uuid`.
   * @throws {SmsInvalidNumberError} when Plivo lists the number in `invalid_number`;
   * {SmsProviderError} for an answer without an id.
   */
  private _resultOf(to: string, body: PlivoAnswer | undefined): SmsRecipientResult {
    const invalid = Array.isArray(body?.invalid_number) ? (body.invalid_number as unknown[]) : [];
    const ids = Array.isArray(body?.message_uuid) ? (body.message_uuid as unknown[]) : [];
    const [id] = ids;
    if (invalid.length > 0 && ids.length === 0) {
      throw new SmsInvalidNumberError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    if (typeof id !== 'string' || id === '') {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    return { to, isAccepted: true, messageId: id };
  }
}
