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
  SMS_BULKSMSNIGERIA_BASE_URL,
  SmsBulksmsnigeriaConfig,
  type SmsBulksmsnigeriaOptions,
} from './config/bulksmsnigeria.config.ts';

/** The setup of `SmsBulksmsnigeria`: `.configure(...)`, `.attach()`. */
export class SmsBulksmsnigeriaSetup extends SmsSetup<SmsBulksmsnigeria, SmsBulksmsnigeriaOptions> {}

/** The longest text of one message: 1,530 characters (`body` of `POST /api/v2/sms`). */
export const SMS_BULKSMSNIGERIA_MAX_CHARS = 1530;

/** The longest sender BulkSMSNigeria takes: 11 characters (`from`). */
const MAX_SENDER_CHARS = 11;

/**
 * The answer of BulkSMSNigeria: `status` (`success` or `error`), `code` (`BSNG-xxxx`), `message`,
 * `data` of a success, `error` (`{ message, code, description }`) of a failure.
 */
interface BsngAnswer {
  readonly status?: unknown;
  readonly code?: unknown;
  readonly message?: unknown;
  readonly data?: unknown;
  readonly error?: unknown;
}

/** `data` of a successful send: the id of the message, its pages, the recipients it skipped. */
interface BsngSent {
  readonly message_id?: unknown;
  readonly page_count?: unknown;
  readonly skipped_recipients?: unknown;
}

/** The code of a success. */
const SUCCESS = 'BSNG-0000';

/** BulkSMSNigeria's codes, which say more than the status. */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  'BSNG-1000': SmsAuthenticationError, // an invalid or missing API token
  'BSNG-1001': SmsAuthenticationError, // an expired API token
  'BSNG-1002': SmsAuthenticationError, // the account is suspended
  'BSNG-1003': SmsAuthenticationError, // the account is not verified (KYC)
  'BSNG-2000': SmsRejectedError, // a validation error
  'BSNG-2001': SmsInvalidNumberError, // an invalid phone number
  'BSNG-2002': SmsRejectedError, // no body, or only characters stripped without unicode
  'BSNG-2003': SmsRejectedError, // no sender id
  'BSNG-2004': SmsRejectedError, // a sender id that is not 3-11 letters and digits
  'BSNG-2005': SmsRejectedError, // a body over the longest length
  'BSNG-2006': SmsInvalidNumberError, // no valid recipient
  'BSNG-2011': SmsRejectedError, // a sender id not registered or not approved
  'BSNG-2012': SmsRejectedError, // the same text to the same recipients within a minute
  'BSNG-2013': SmsRejectedError, // a message not permitted on the route
  'BSNG-3000': SmsQuotaError, // not enough balance in the wallet
  'BSNG-3001': SmsQuotaError, // a transaction limit
  'BSNG-3002': SmsQuotaError, // the minimum balance is not met
  'BSNG-4000': SmsProviderError, // the processing failed
  'BSNG-4001': SmsUnavailableError, // the SMS gateway is unavailable
  'BSNG-4002': SmsRejectedError, // an invalid gateway
  'BSNG-4003': SmsQuotaError, // the rate limit
  'BSNG-5000': SmsProviderError, // an internal error
  'BSNG-5001': SmsUnavailableError, // the service is unavailable for a while
};

/** The final statuses of a callback; any other one is not delivered (BulkSMSNigeria's rule). */
const BSNG_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  delivrd: 'delivered',
  delivered: 'delivered',
  success: 'delivered',
  expired: 'expired',
  rejectd: 'rejected',
  rejected: 'rejected',
};

/** The reason of a recipient BulkSMSNigeria skipped (no approved sender on its network). */
const SKIPPED = 'skipped';

/**
 * BulkSMSNigeria over its REST API v2 (`POST https://www.bulksmsnigeria.com/api/v2/sms`), through
 * `HttpClient` of `@leyyo/http`, without an SDK: a JSON body, the API token as a Bearer token.
 * `SmsBulksmsnigeria.configure(SMS_BULKSMSNIGERIA_CONFIG)` reads `SMS_BULKSMSNIGERIA_*`,
 * `.configure({ apiToken })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`).
 *
 * One call sends to every recipient (`to`, a comma-separated list) and answers one `message_id`,
 * the id of the send; the callbacks carry it with the recipient. Templates, validity and
 * scheduling are refused, tags dropped; the reference goes as `customer_reference`. Opening makes
 * no call; `ping` reads the balance.
 */
export class SmsBulksmsnigeria extends SmsBase<HttpClient, SmsBulksmsnigeriaOptions> {
  /** The setup of a BulkSMSNigeria connection; `main` without a name. */
  static create(name?: string): SmsBulksmsnigeriaSetup {
    return new SmsBulksmsnigeriaSetup(
      name,
      (settings, n, _library, hooks) => new SmsBulksmsnigeria(n, settings, hooks),
      SmsBulksmsnigeriaConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsBulksmsnigeriaOptions, SmsBulksmsnigeriaOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('bulksmsnigeria', name, settings, undefined, hooks);
  }

  /**
   * A callback: a JSON `POST` per recipient once its outcome is final, checked by the secret of
   * its address (`reportSecret`, the query parameter `secret`), since BulkSMSNigeria signs no
   * callback. One report: `message_id`, `recipient`, `delivery_status` (the fields at the top, or
   * in `data` for older integrations). `delivrd`, `delivered` and `success` are delivered; any
   * other status is not, with the status as the reason.
   * @see https://www.bulksmsnigeria.com/api
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const top = this.reportJsonOf(wire);
    const nested = top['data'];
    const inner: Readonly<Record<string, unknown>> =
      typeof nested === 'object' && nested !== null ? (nested as Record<string, unknown>) : {};
    const text = (key: string): string | undefined => {
      const value = top[key] ?? inner[key];
      return typeof value === 'string' && value !== ''
        ? value
        : typeof value === 'number'
          ? String(value)
          : undefined;
    };
    const messageId = text('message_id');
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = text('delivery_status') ?? '';
    const status = BSNG_STATUSES[providerStatus.toLowerCase()] ?? 'failed';
    const recipient = text('recipient');
    return [
      {
        messageId,
        ...(recipient === undefined ? {} : { to: `+${recipient.replace(/^\+/, '')}` }),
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
  protected override transportOf(options: SmsBulksmsnigeriaOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.bulksmsnigeria.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiToken, baseUrl, callTimeoutMs } = this.resolved();
    if (apiToken.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.bulksmsnigeria.missing-credentials',
        'A BulkSMSNigeria connection needs an API token',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'BulkSMSNigeria takes the API token of the account as a Bearer token on every call.',
          fix: 'Give SMS_BULKSMSNIGERIA_API_TOKEN, an API token of the BulkSMSNigeria dashboard.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'bulksmsnigeria',
        baseUrl: baseUrl ?? SMS_BULKSMSNIGERIA_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider: () => Promise.resolve(apiToken),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Reads the balance (`GET /api/v2/balance`), a free call that checks the token. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get<BsngAnswer | undefined>('api/v2/balance', {
      signal,
      retry: false,
    });
    if (body?.status !== 'success') {
      throw this._failureOf(body, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post<BsngAnswer | undefined>('api/v2/sms', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const data = (
      typeof body?.data === 'object' && body.data !== null ? body.data : {}
    ) as BsngSent;
    const id = data.message_id;
    const messageId = typeof id === 'number' ? String(id) : id;
    if (body?.status !== 'success' || typeof messageId !== 'string' || messageId === '') {
      throw this._failureOf(body, 'send');
    }
    const skipped = this._skippedOf(
      data.skipped_recipients ?? (body as BsngSent).skipped_recipients,
    );
    const pages = Number(data.page_count);
    const results = wire.to.map((to): SmsRecipientResult =>
      skipped.has(this._numberOf(to))
        ? { to, isAccepted: false, reason: SKIPPED }
        : {
            to,
            isAccepted: true,
            ...(Number.isInteger(pages) && pages > 0 ? { segments: pages } : {}),
          },
    );
    if (results.every((r) => !r.isAccepted)) {
      throw new SmsRejectedError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason: SKIPPED,
      });
    }
    return { batchId: messageId, results };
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

  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const code = this._codeOf(e.sensitive['body']);
    return code === undefined || CODES[code] === undefined ? undefined : code;
  }

  /**
   * The error of an answer that is no success (an error inside a `200`, a success without its
   * id): the class of its code, else `SmsProviderError`; the answer in its sensitive params.
   */
  private _failureOf(body: BsngAnswer | undefined, op: string): BaseError {
    const code = this._codeOf(body);
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined || code === SUCCESS ? {} : { reason: code }),
      $sensitive: { body },
    });
  }

  /** The `BSNG-xxxx` code of an answer: `code`, else `error.code`. */
  private _codeOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null) {
      return undefined;
    }
    const { code, error } = answer as BsngAnswer;
    if (typeof code === 'string' && code !== '') {
      return code;
    }
    if (typeof error === 'object' && error !== null && 'code' in error) {
      return typeof error.code === 'string' && error.code !== '' ? error.code : undefined;
    }
    return undefined;
  }

  /**
   * The numbers of `skipped_recipients` (its shape is not documented: numbers, or objects with
   * `recipient`, `phone`, `number` or `to`), digits only.
   */
  private _skippedOf(list: unknown): ReadonlySet<string> {
    if (!Array.isArray(list)) {
      return new Set();
    }
    const numbers = (list as readonly unknown[]).map((i) => {
      const value =
        typeof i === 'object' && i !== null
          ? ((i as Record<string, unknown>)['recipient'] ??
            (i as Record<string, unknown>)['phone'] ??
            (i as Record<string, unknown>)['number'] ??
            (i as Record<string, unknown>)['to'])
          : i;
      return typeof value === 'string' || typeof value === 'number'
        ? String(value).replace(/\D/g, '')
        : '';
    });
    return new Set(numbers.filter((n) => n !== ''));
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
      // The API sends a text; it has no templates.
      refuse('template');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      refuse('validity');
    }
    if (wire.sendAt !== undefined) {
      // The API reference documents no scheduling field.
      refuse('send-at');
    }
    if ((wire.text ?? '').length > SMS_BULKSMSNIGERIA_MAX_CHARS) {
      refuse('text');
    }
    const from = wire.from;
    if (from === undefined || this._numberOf(from.value).length > MAX_SENDER_CHARS) {
      // `from` is required and at most 11 characters.
      refuse('from');
    }
  }

  /**
   * The body: `from`, `to` (every number without `+`, comma-separated), `body`, `unicode` for a
   * text that needs UCS-2 (else emoji are stripped), the `gateway`, `callback_url` and
   * `customer_reference`.
   */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { gateway, callbackUrl } = this.resolved();
    const fields: Record<string, unknown> = {
      from: this._numberOf(wire.from?.value ?? ''),
      to: wire.to.map((to) => this._numberOf(to)).join(','),
      body: wire.text ?? '',
      unicode: wire.counted?.encoding === 'ucs-2' ? true : undefined,
      gateway,
      callback_url: callbackUrl,
      customer_reference: wire.reference,
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /** A number or a numeric sender as BulkSMSNigeria writes it: without `+`. */
  private _numberOf(value: string): string {
    return value.startsWith('+') ? value.slice(1) : value;
  }
}
