import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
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
  type SignableRequest,
} from '@leyyo/http';
import { createHash } from 'node:crypto';
import { SMS_OVH_BASE_URLS, SmsOvhConfig, type SmsOvhOptions } from './config/ovh.config.ts';

/** The setup of `SmsOvh`: `.configure(...)`, `.attach()`. */
export class SmsOvhSetup extends SmsSetup<SmsOvh, SmsOvhOptions> {}

/** The most concatenated parts of one message (OVHcloud's SMS FAQ). */
export const SMS_OVH_MAX_PARTS = 6;

/** The characters of OVHcloud's STOP clause, taken from the first part of a commercial message. */
const STOP_CLAUSE_UNITS = 11;

/** The units of a part of a concatenated message, by encoding. */
const PART_UNITS = { 'gsm-7': 153, 'ucs-2': 67 } as const;

/** A minute, the unit of `differedPeriod` and `validityPeriod`. */
const MINUTE_MS = 60_000;

/** An alphanumeric sender OVHcloud takes: letters and digits only. */
const SENDER = /^[A-Za-z0-9]+$/;

/** The reason of a recipient OVHcloud listed in `invalidReceivers`. */
const INVALID_RECEIVER = 'invalid-receiver';

/** The answer of `POST /sms/{serviceName}/jobs` (`sms.SmsSendingReport`). */
interface OvhAnswer {
  readonly ids?: unknown;
  readonly validReceivers?: unknown;
  readonly invalidReceivers?: unknown;
}

/** The lists of an answer: the ids, the valid and the invalid receivers. */
interface Answered {
  readonly ids: readonly unknown[];
  readonly valid: readonly unknown[];
  readonly invalid: readonly unknown[];
}

/** The status of a delivery report, by its DLR id (`description`). */
const DLR_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  '0': 'queued', // creating or pending
  '1': 'delivered', // success
  '2': 'failed', // failed
  '4': 'sent', // pending at the operator
  '8': 'sent', // buffered
  '16': 'failed', // error, not billed
};

/** The ptt codes of a failure that are more than `failed`. */
const PTT_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  '8': 'expired', // expired within the operator's SMSC
  '23': 'rejected', // an invalid, blacklisted or barred number
  '28': 'rejected', // suspected spam
  '29': 'rejected', // content not permitted
  '33': 'rejected', // a parental lock
  '76': 'rejected', // the ported destination blocked the client
  '202': 'rejected', // the ported destination blocked the client
};

/** The `errorCode` values of OVHcloud's error answers that say more than the status. */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  INVALID_SIGNATURE: SmsAuthenticationError, // the signature does not match (a wrong secret)
  INVALID_HEADER: SmsAuthenticationError, // a wrong X-Ovh-* header, a timestamp off the clock
  INVALID_KEY: SmsAuthenticationError, // an unknown application key
  INVALID_CREDENTIAL: SmsAuthenticationError, // an unknown or expired consumer key
  NOT_CREDENTIAL: SmsAuthenticationError, // no consumer key
  NOT_GRANTED_CALL: SmsAuthenticationError, // the consumer key may not call the path
  FORBIDDEN: SmsAuthenticationError, // the account may not do it
};

/**
 * OVHcloud over its SMS API (`POST /sms/{serviceName}/jobs`, or `/users/{login}/jobs` of an SMS
 * user), through `HttpClient` of `@leyyo/http`, without OVHcloud's wrapper: every request is
 * signed by the client's `signer` (`X-Ovh-Application`, `X-Ovh-Consumer`, `X-Ovh-Timestamp` and
 * `X-Ovh-Signature`, `$1$` and the SHA-1 of the application secret, the consumer key, the method,
 * the full URL, the body and the timestamp, joined by `+`). `SmsOvh.configure(SMS_OVH_CONFIG)`
 * reads `SMS_OVH_*`, `.configure({ applicationKey, applicationSecret, consumerKey, serviceName })`
 * takes the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * A message goes as one job to every recipient; OVHcloud answers an id per valid recipient and
 * lists the invalid ones. Templates are refused, tags dropped, the reference sent as `tag`.
 * Opening asks the API for its time (`GET /auth/time`, unsigned), so the timestamps follow its
 * clock.
 */
export class SmsOvh extends SmsBase<HttpClient, SmsOvhOptions> {
  /** How far the API's clock is ahead of this one, in seconds; set when the connection opens. */
  private _clockOffsetS = 0;

  /** The setup of an OVHcloud connection; `main` without a name. */
  static create(name?: string): SmsOvhSetup {
    return new SmsOvhSetup(
      name,
      (settings, n, _library, hooks) => new SmsOvh(n, settings, hooks),
      SmsOvhConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsOvhOptions, SmsOvhOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('ovh', name, settings, undefined, hooks);
  }

  /**
   * A delivery report: OVHcloud calls the callback URL of the account or of the SMS user with
   * `id`, `ptt`, `date`, `description` (the DLR id) and `descriptionDlr` in its query (a form body
   * is read too), checked by the secret of that address (`reportSecret`, the query parameter
   * `secret`), since OVHcloud signs no report. The `messageId` is `id`, an id of the answer of a
   * send.
   * @see https://docs.ovhcloud.com/en/guides/web-cloud/messaging/sms/sms-users
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const query = new URL(wire.url ?? '', 'http://report.invalid').searchParams;
    const form = wire.body.trim() === '' ? {} : this.reportFormOf(wire);
    const field = (key: string): string | undefined => {
      const value = query.get(key) ?? form[key];
      return value === undefined || value === '' ? undefined : value;
    };
    const messageId = field('id');
    if (messageId === undefined) {
      throw this.refuseReport('a report without id');
    }
    const dlr = field('description') ?? '';
    const ptt = field('ptt');
    const status = this._reportStatusOf(dlr, ptt);
    const at = this._reportTimeOf(field('date'));
    const isFailure = status === 'failed' || status === 'expired' || status === 'rejected';
    return [
      {
        messageId,
        status,
        providerStatus: field('descriptionDlr') ?? dlr,
        ...(isFailure && ptt !== undefined ? { reason: ptt } : {}),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /** The status of a report: by its DLR id, a failure made more precise by its ptt code. */
  private _reportStatusOf(dlr: string, ptt: string | undefined): SmsReportStatus {
    const status = DLR_STATUSES[dlr] ?? 'unknown';
    return status === 'failed' && ptt !== undefined ? (PTT_STATUSES[ptt] ?? status) : status;
  }

  /** The `date` of a report in ISO 8601 (a date, or seconds since the epoch); none when unread. */
  private _reportTimeOf(date: string | undefined): string | undefined {
    if (date === undefined) {
      return undefined;
    }
    const at = new Date(/^\d+$/.test(date) ? Number(date) * 1000 : date);
    return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the regions' addresses are `https`.
   */
  protected override transportOf(options: SmsOvhOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client and reads the API's clock (`GET /auth/time`, unsigned).
   * @throws {DeveloperError} `leyyo.sms.ovh.missing-credentials`,
   * `leyyo.sms.ovh.missing-service-name`.
   */
  protected async open(): Promise<HttpClient> {
    const {
      applicationKey,
      applicationSecret,
      consumerKey,
      serviceName,
      region,
      baseUrl,
      callTimeoutMs,
    } = this.resolved();
    if (!applicationKey || !applicationSecret || !consumerKey) {
      throw new DeveloperError(
        'leyyo.sms.ovh.missing-credentials',
        'An OVHcloud connection needs the application key, the application secret and the consumer key',
        {
          connection: this.name,
          driver: this.tech,
          hint: "OVHcloud signs every request with the three keys of a token, made on the token page of the account's region with the right POST /sms/*/jobs.",
          fix: 'Give SMS_OVH_APPLICATION_KEY, SMS_OVH_APPLICATION_SECRET and SMS_OVH_CONSUMER_KEY (https://eu.api.ovh.com/createToken/?POST=/sms/*/jobs&GET=/sms/*).',
        },
      );
    }
    if (!serviceName) {
      throw new DeveloperError(
        'leyyo.sms.ovh.missing-service-name',
        'An OVHcloud connection needs the SMS account the messages go from',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The jobs are created under /sms/{serviceName}; the service name of an SMS account looks like sms-xx11111-1 and is listed by GET /sms.',
          fix: 'Give SMS_OVH_SERVICE_NAME=sms-xx11111-1.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    const client = new HttpClient({
      ...this.insecureOption(),
      name: 'ovh',
      baseUrl: baseUrl ?? SMS_OVH_BASE_URLS[region ?? 'eu'],
      // A third party: no correlation id, no baggage; only its own signature.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      signer: (request) => this._sign(request),
      // 0 leaves the time to the client's provider.
      ...(timeoutMs === 0 ? {} : { timeoutMs }),
    });
    await this._readClock(client, undefined);
    return client;
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    this._clockOffsetS = 0;
    return Promise.resolve();
  }

  /** `GET /auth/time`: free and unsigned; reads the API's clock again. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await this._readClock(native, signal);
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { serviceName, login } = this.resolved();
    const account = `sms/${encodeURIComponent(serviceName)}`;
    const path =
      login === undefined || login === ''
        ? `${account}/jobs`
        : `${account}/users/${encodeURIComponent(login)}/jobs`;
    const { body } = await native.post<OvhAnswer | undefined>(path, this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const ids = body?.ids;
    const valid = body?.validReceivers;
    if (!Array.isArray(ids) || !Array.isArray(valid)) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const invalid: readonly unknown[] = Array.isArray(body?.invalidReceivers)
      ? body.invalidReceivers
      : [];
    const answered: Answered = { ids, valid, invalid };
    const results = wire.to.map((to) => this._resultOf(to, wire, answered));
    if (results.every((r) => !r.isAccepted)) {
      throw new SmsInvalidNumberError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason: INVALID_RECEIVER,
      });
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
    const code = this._codeOf(e.sensitive['body']);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The `errorCode` of OVHcloud's error answer (`NOT_GRANTED_CALL`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /**
   * The headers of OVHcloud's signature: `$1$` and the SHA-1 (hex) of the application secret, the
   * consumer key, the method, the full URL, the body and the timestamp, joined by `+`.
   * @see https://github.com/ovh/python-ovh/blob/master/ovh/client.py
   */
  private _sign(request: SignableRequest): Readonly<Record<string, string>> {
    const { applicationKey, applicationSecret, consumerKey } = this.resolved();
    const timestamp = String(Math.floor(Date.now() / 1000) + this._clockOffsetS);
    const hash = createHash('sha1')
      .update(`${applicationSecret}+${consumerKey}+${request.method.toUpperCase()}+${request.url}+`)
      .update(request.body ?? new Uint8Array())
      .update(`+${timestamp}`)
      .digest('hex');
    return {
      'X-Ovh-Application': applicationKey,
      'X-Ovh-Consumer': consumerKey,
      'X-Ovh-Timestamp': timestamp,
      'X-Ovh-Signature': `$1$${hash}`,
    };
  }

  /** Reads the API's clock (`GET /auth/time`, unsigned); keeps the local one for another answer. */
  private async _readClock(client: HttpClient, signal: AbortSignal | undefined): Promise<void> {
    const { body } = await client.get('auth/time', {
      shouldSendToken: false,
      retry: false,
      ...(signal === undefined ? {} : { signal }),
    });
    const server = typeof body === 'number' ? body : Number(typeof body === 'string' ? body : NaN);
    if (Number.isInteger(server) && server > 0) {
      this._clockOffsetS = server - Math.floor(Date.now() / 1000);
    }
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
      // The SMS API sends a text; OVHcloud keeps no templates.
      refuse('template');
    }
    const from = wire.from;
    if (from !== undefined && (from.kind !== 'alphanumeric' || !SENDER.test(from.value))) {
      // A sender is a validated name of letters and digits; a phone number cannot be one.
      refuse('from');
    }
    const counted = wire.counted;
    if (counted !== undefined) {
      const stop = this.resolved().isCommercial === true ? STOP_CLAUSE_UNITS : 0;
      const isTooLong =
        stop === 0
          ? counted.segments > SMS_OVH_MAX_PARTS
          : counted.units + stop > PART_UNITS[counted.encoding] * SMS_OVH_MAX_PARTS;
      if (isTooLong) {
        refuse('text');
      }
    }
  }

  /** The body of a job: one message to every recipient. */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { isCommercial, canReply, priority } = this.resolved();
    const { from, sendAt, validityMs, reference } = wire;
    const deferred =
      sendAt === undefined ? 0 : Math.ceil((sendAt.getTime() - Date.now()) / MINUTE_MS);
    return {
      charset: 'UTF-8',
      message: wire.text ?? '',
      receivers: [...wire.to],
      ...(from === undefined
        ? canReply === true
          ? { senderForResponse: true }
          : {}
        : { sender: from.value }),
      noStopClause: isCommercial !== true,
      ...(priority === undefined ? {} : { priority }),
      ...(deferred > 0 ? { differedPeriod: deferred } : {}),
      ...(validityMs === undefined
        ? {}
        : { validityPeriod: Math.max(Math.ceil(validityMs / MINUTE_MS), 1) }),
      ...(reference === undefined ? {} : { tag: reference }),
    };
  }

  /**
   * The result of one recipient: refused when OVHcloud listed it in `invalidReceivers`, else
   * accepted with the id at its place in `validReceivers` and the parts the base counted.
   */
  private _resultOf(to: string, wire: WireSms, answered: Answered): SmsRecipientResult {
    const { ids, valid, invalid } = answered;
    const digits = this._digitsOf(to);
    if (invalid.some((r) => this._digitsOf(r) === digits)) {
      return { to, isAccepted: false, reason: INVALID_RECEIVER };
    }
    const id = ids[valid.findIndex((r) => this._digitsOf(r) === digits)];
    const segments = wire.counted?.segments;
    return {
      to,
      isAccepted: true,
      ...(typeof id === 'number' || (typeof id === 'string' && id !== '')
        ? { messageId: String(id) }
        : {}),
      ...(segments === undefined ? {} : { segments }),
    };
  }

  /** The digits of a number in any of OVHcloud's forms (`+33...`, `0033...`), without `00`. */
  private _digitsOf(value: unknown): string | undefined {
    if (typeof value !== 'string') {
      return undefined;
    }
    const digits = value.replace(/\D/g, '');
    return value.trim().startsWith('+') ? digits : digits.replace(/^00/, '');
  }

  /** The `errorCode` of an error answer: `{ class, message, errorCode, httpCode }`. */
  private _codeOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null || !('errorCode' in answer)) {
      return undefined;
    }
    return typeof answer.errorCode === 'string' ? answer.errorCode : undefined;
  }
}
