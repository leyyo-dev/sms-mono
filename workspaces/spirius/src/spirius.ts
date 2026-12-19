import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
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
  SMS_SPIRIUS_BASE_URL,
  SmsSpiriusConfig,
  type SmsSpiriusOptions,
} from './config/spirius.config.ts';

/** The setup of `SmsSpirius`: `.configure(...)`, `.attach()`. */
export class SmsSpiriusSetup extends SmsSetup<SmsSpirius, SmsSpiriusOptions> {}

/** The most recipients of one request (`to`). */
export const SMS_SPIRIUS_MAX_RECIPIENTS = 50;

/** The most parts of one message: Spirius refuses a text longer than 10 concatenated SMS. */
export const SMS_SPIRIUS_MAX_PARTS = 10;

/** A minute, the unit of `validityPeriod`. */
const MINUTE_MS = 60_000;

/** The longest `validityPeriod`: 20,160 minutes (two weeks). */
const MAX_VALIDITY_MINUTES = 20_160;

/** The longest `externalMessageId`. */
const MAX_EXTERNAL_ID = 64;

/** The time zone the driver writes `sendAt` in. */
const SEND_AT_TIME_ZONE = 'UTC';

/**
 * The HTTP statuses of the send endpoint that say more than `classOfStatus` of the base: 402
 * (Payment required) answers `Account is disabled`.
 */
const STATUSES: Readonly<Partial<Record<number, SmsErrorClass>>> = {
  402: SmsAuthenticationError,
};

/** The offsets of the time zones of a report (`timezone`). */
const ZONES: Readonly<Record<string, string>> = { CET: '+01:00', CEST: '+02:00' };

/** The `statusCode` of a report whose `result` is 2 (failed to deliver). */
const FAILURES: Readonly<Record<number, SmsReportStatus>> = {
  1: 'failed', // the message could not be delivered
  2: 'rejected', // the message could not be routed
  3: 'expired', // the validity period expired
  4: 'unknown', // unknown transaction id
  5: 'failed', // internal error
};

/** The answer of `POST /sms/mt/send` (`202`), and the `detail` of an error answer. */
interface SpiriusAnswer {
  readonly detail?: unknown;
  readonly numberOfSms?: unknown;
  readonly transactionId?: unknown;
  readonly remainingRequestQuota?: unknown;
}

/** A report's time, `YYYY-MM-DD HH:mm:ss`. */
const REPORT_TIME = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/;

/**
 * Spirius (Sweden) over its REST SMS API (`POST /sms/mt/send`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: one request with up to 50 recipients, authenticated with Basic of
 * the API account. `SmsSpirius.configure(SMS_SPIRIUS_CONFIG)` reads `SMS_SPIRIUS_*`,
 * `.configure({ username, password })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Spirius answers `202` with a `transactionId` (one per recipient for a list) and the SMS of the
 * message; a request is taken or refused whole. Templates are refused, tags dropped. Opening makes
 * no call.
 */
export class SmsSpirius extends SmsBase<HttpClient, SmsSpiriusOptions> {
  /** The setup of a Spirius connection; `main` without a name. */
  static create(name?: string): SmsSpiriusSetup {
    return new SmsSpiriusSetup(
      name,
      (settings, n, _library, hooks) => new SmsSpirius(n, settings, hooks),
      SmsSpiriusConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSpiriusOptions, SmsSpiriusOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('spirius', name, settings, undefined, hooks);
  }

  /**
   * A delivery report (the JSON of the SMS status webhook), checked by the secret of its address
   * (`reportSecret`, the query parameter `secret`), since Spirius signs no webhook. The
   * `messageId` is `transactionId`; `result` 1 is `delivered`, 32 (pending) `sent`, 2 by its
   * `statusCode` (1 and 5 `failed`, 2 `rejected`, 3 `expired`, 4 `unknown`), which is its reason.
   * A body without a `transactionId` gives no report.
   * @see https://developer.spirius.com/api/sms/#tag/Mobile-Terminated-SMS/operation/webhookDlr
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const item = this.reportJsonOf(wire);
    const transactionId = item['transactionId'];
    if (typeof transactionId !== 'string' || transactionId === '') {
      return [];
    }
    const result = item['result'];
    const code = item['statusCode'];
    let status: SmsReportStatus = 'unknown';
    let reason: string | undefined;
    if (result === 1) {
      status = 'delivered';
    } else if (result === 32) {
      status = 'sent';
    } else if (result === 2) {
      status = typeof code === 'number' ? (FAILURES[code] ?? 'failed') : 'failed';
      reason = typeof code === 'number' ? String(code) : undefined;
    }
    const at = this._timeOf(item['timestamp'], item['timezone']);
    return [
      {
        messageId: transactionId,
        status,
        providerStatus: typeof result === 'number' ? String(result) : '',
        ...(reason === undefined ? {} : { reason }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSpiriusOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.spirius.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, password, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || !password) {
      throw new DeveloperError(
        'leyyo.sms.spirius.missing-credentials',
        'A Spirius connection needs the username and the password of the API account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The SMS API of Spirius authenticates every request with Basic of the API account (username and password from the customer portal).',
          fix: 'Give SMS_SPIRIUS_USERNAME and SMS_SPIRIUS_PASSWORD, and keep "Enforce HMAC signature" off in the portal.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'spirius',
        baseUrl: baseUrl ?? SMS_SPIRIUS_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user: username, password },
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
    const { body } = await native.post<SpiriusAnswer | undefined>(
      'sms/mt/send',
      this._requestOf(wire),
      { headers: { Accept: 'application/json' }, signal, retry: false },
    );
    const ids = this._idsOf(body?.transactionId);
    const count = Number(body?.numberOfSms);
    // `numberOfSms` counts the SMS of the message, which every recipient gets.
    const segments = Number.isInteger(count) && count > 0 ? count : 0;
    // One id per recipient, in their order; a single id for several recipients is the batch's.
    const isPerRecipient = ids.length === wire.to.length;
    return {
      ...(!isPerRecipient && ids.length === 1 ? { batchId: ids[0] } : {}),
      results: wire.to.map((to, index) => {
        const messageId = isPerRecipient ? ids[index] : undefined;
        return {
          to,
          isAccepted: true,
          ...(messageId === undefined ? {} : { messageId }),
          ...(segments > 0 ? { segments } : {}),
        };
      }),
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
    // Spirius answers no codes, only a `detail` text: the status says it.
    const status = e.params['status'];
    return typeof status === 'number'
      ? (STATUSES[status] ?? this.classOfStatus(status))
      : undefined;
  }

  /** The `detail` of an error answer (`Missing 'from' parameter`), the `reason` of its error. */
  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const body = e.sensitive['body'];
    if (typeof body !== 'object' || body === null || !('detail' in body)) {
      return undefined;
    }
    return typeof body.detail === 'string' && body.detail !== '' ? body.detail : undefined;
  }

  /**
   * What the send endpoint cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The SMS API sends a text; it has no templates.
      refuse('template');
    }
    if (wire.to.length > SMS_SPIRIUS_MAX_RECIPIENTS) {
      refuse('to');
    }
    if (wire.counted !== undefined && wire.counted.segments > SMS_SPIRIUS_MAX_PARTS) {
      // Spirius refuses a text of more than 10 concatenated SMS with a 400.
      refuse('text');
    }
    const { validityMs, reference } = wire;
    if (
      validityMs !== undefined &&
      (validityMs < MINUTE_MS || validityMs > MAX_VALIDITY_MINUTES * MINUTE_MS)
    ) {
      refuse('validity');
    }
    if (reference !== undefined && reference.length > MAX_EXTERNAL_ID) {
      refuse('reference');
    }
  }

  /** The body of `POST /sms/mt/send`: one message to every recipient. */
  private _requestOf(wire: WireSms): Record<string, unknown> {
    const { notifyUrl, isDryRun } = this.resolved();
    const { from, sendAt, validityMs, reference } = wire;
    return {
      message: wire.text ?? '',
      // The documented form of one recipient is a string; several go as a list.
      to: wire.to.length === 1 ? wire.to[0] : [...wire.to],
      ...(from === undefined ? {} : this._senderOf(from)),
      ...(sendAt === undefined
        ? {}
        : { sendAt: this._sendAtOf(sendAt), sendAtTimeZone: SEND_AT_TIME_ZONE }),
      ...(validityMs === undefined ? {} : { validityPeriod: Math.ceil(validityMs / MINUTE_MS) }),
      ...(reference === undefined ? {} : { externalMessageId: reference }),
      ...(notifyUrl === undefined ? {} : { deliveryReport: true, dlrCallbackUrl: notifyUrl }),
      ...(isDryRun === true ? { dryRun: true } : {}),
    };
  }

  /** `from` and `fromType` of a sender: a phone number in E.164 with its `+`. */
  private _senderOf(from: WireSender): Record<string, string> {
    switch (from.kind) {
      case 'phone':
        return { from: from.value, fromType: 'international' };
      case 'short-code':
        return { from: from.value, fromType: 'short' };
      case 'alphanumeric':
        return { from: from.value, fromType: 'alphanumeric' };
    }
  }

  /** `sendAt` in UTC as `YYYY-MM-DD HH:mm:ss`, the seconds rounded up so it stays ahead. */
  private _sendAtOf(sendAt: Date): string {
    const at = new Date(Math.ceil(sendAt.getTime() / 1000) * 1000);
    return at.toISOString().slice(0, 19).replace('T', ' ');
  }

  /** The `transactionId` of an answer as a list: one, several, or none. */
  private _idsOf(value: unknown): readonly string[] {
    if (typeof value === 'string') {
      return value === '' ? [] : [value];
    }
    if (
      Array.isArray(value) &&
      value.every((i): i is string => typeof i === 'string' && i !== '')
    ) {
      return value;
    }
    return [];
  }

  /**
   * A time of a report (`YYYY-MM-DD HH:mm:ss` in `CET` or `CEST`) as ISO 8601 in UTC; `undefined`
   * for none or one that cannot be read.
   */
  private _timeOf(value: unknown, zone: unknown): string | undefined {
    const offset = typeof zone === 'string' ? ZONES[zone] : undefined;
    const match = typeof value === 'string' ? REPORT_TIME.exec(value) : null;
    if (offset === undefined || match === null) {
      return undefined;
    }
    const date = new Date(`${match[1] ?? ''}T${match[2] ?? ''}${offset}`);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
}
