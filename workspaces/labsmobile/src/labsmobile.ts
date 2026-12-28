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
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_LABSMOBILE_BASE_URL,
  SmsLabsmobileConfig,
  type SmsLabsmobileOptions,
} from './config/labsmobile.config.ts';

/** The setup of `SmsLabsmobile`: `.configure(...)`, `.attach()`. */
export class SmsLabsmobileSetup extends SmsSetup<SmsLabsmobile, SmsLabsmobileOptions> {}

/** The most recipients of one request: LabsMobile's default limit per batch. */
export const SMS_LABSMOBILE_MAX_RECIPIENTS = 10_000;

/** The longest `label`, which carries the reference. */
const MAX_LABEL_LENGTH = 255;

/** A second, the unit of `scheduled`. */
const SECOND_MS = 1000;

/** A time of a report: `YYYY-MM-DD HH:MM:SS`, in GMT. */
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/;

/** The answer of `POST /json/send`; a code other than `0` is an error, also in a `200`. */
interface LabsmobileAnswer {
  readonly subid?: unknown;
  readonly code?: unknown;
  readonly message?: unknown;
}

/** The classes of LabsMobile's result codes, and of the HTTP statuses it repeats as a code. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '10': SmsRejectedError, // missing data in the request
  '11': SmsRejectedError, // a badly formed request
  '20': SmsRejectedError, // no message element
  '21': SmsRejectedError, // an empty message
  '23': SmsInvalidNumberError, // no recipients: none of the given ones was usable
  '24': SmsRejectedError, // too many recipients
  '27': SmsRejectedError, // invalid characters in the message
  '28': SmsRejectedError, // a subid that is too long
  '30': SmsProviderError, // an error while sending the message
  '35': SmsQuotaError, // not enough credit
  '39': SmsRejectedError, // an invalid scheduled time
  '41': SmsRejectedError, // a scheduled message in test mode
  '51': SmsRejectedError, // a compulsory field is not defined
  '401': SmsAuthenticationError, // the credentials
  '402': SmsQuotaError, // not enough credit
  '403': SmsAuthenticationError, // the IP filter or a usage policy
};

/** The delivery states of the `acklevel` of a report that is no failure. */
const LEVELS: Readonly<Record<string, SmsReportStatus>> = {
  operator: 'sent', // the operator took the message
  handset: 'delivered',
};

/** The failures by the `desc` of a report; any other one is `failed`. */
const FAILURES: Readonly<Record<string, SmsReportStatus>> = {
  BLOCKED: 'rejected', // a security or spam filter
  REJECTD: 'rejected', // a policy of the operator or the device
  EXPIRED: 'expired',
  UNDELIV: 'failed',
  UNKNOWN: 'failed',
};

/**
 * LabsMobile over its JSON API (`POST https://api.labsmobile.com/json/send`), through
 * `HttpClient` of `@leyyo/http`, without an SDK: one request to every recipient, Basic
 * authentication of the username and an API token. `SmsLabsmobile.configure(SMS_LABSMOBILE_CONFIG)`
 * reads `SMS_LABSMOBILE_*`, `.configure({ username, apiToken })` takes the options. The
 * application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * LabsMobile answers one `subid` for the request and nothing per recipient. Templates and a
 * validity are refused, tags dropped. Opening makes no call; `ping` reads the balance.
 */
export class SmsLabsmobile extends SmsBase<HttpClient, SmsLabsmobileOptions> {
  /** The setup of a LabsMobile connection; `main` without a name. */
  static create(name?: string): SmsLabsmobileSetup {
    return new SmsLabsmobileSetup(
      name,
      (settings, n, _library, hooks) => new SmsLabsmobile(n, settings, hooks),
      SmsLabsmobileConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsLabsmobileOptions, SmsLabsmobileOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('labsmobile', name, settings, undefined, hooks);
  }

  /**
   * A status report: the query of a GET to the address (`subid`, `msisdn`, `acklevel`, `status`,
   * `desc`, `timestamp` in GMT), checked by the secret of its address (`reportSecret`, the query
   * parameter `secret`), since LabsMobile signs no report. The `messageId` is `subid`, the one of
   * the send, the same for every recipient. A report of another `type` than `sms` is skipped.
   * @see https://www.labsmobile.com/en/sms-api/api-versions/http-rest-post-json
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const query = new URL(wire.url ?? '', 'http://report.invalid').searchParams;
    const field = (name: string): string => query.get(name)?.trim() ?? '';
    const messageId = field('subid');
    const type = field('type').toLowerCase();
    if (messageId === '' || (type !== '' && type !== 'sms')) {
      return [];
    }
    const level = field('acklevel').toLowerCase();
    const description = field('desc').toUpperCase();
    const isFailure = level === 'error' || field('status').toLowerCase() === 'ko';
    const status = isFailure ? (FAILURES[description] ?? 'failed') : (LEVELS[level] ?? 'unknown');
    const reason = description === '' ? level : description;
    const number = field('msisdn').replace(/\D/g, '');
    const at = this._timeOf(field('timestamp'));
    return [
      {
        messageId,
        ...(number === '' ? {} : { to: `+${number}` }),
        status,
        providerStatus: level,
        ...((isFailure || status === 'unknown') && reason !== '' ? { reason } : {}),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsLabsmobileOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.labsmobile.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, apiToken, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || username.trim() === '' || !apiToken || apiToken.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.labsmobile.missing-credentials',
        'A LabsMobile connection needs the username and an API token of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'LabsMobile takes the username (the registration e-mail address) and an API token, made in the API Settings of the account, as Basic authentication of every call.',
          fix: 'Give SMS_LABSMOBILE_USERNAME and SMS_LABSMOBILE_API_TOKEN.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'labsmobile',
        baseUrl: baseUrl ?? SMS_LABSMOBILE_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user: username, password: apiToken },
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
   * Reads the credits of the account (`GET /json/balance`), which proves the credentials; it
   * sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('json/balance', { signal, retry: false });
    const answer = this._answerOf(body);
    const code = this._codeOf(answer);
    if (answer === undefined || !('credits' in answer) || (code !== undefined && code !== '0')) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post('json/send', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const answer = this._answerOf(body);
    const subid = answer?.subid;
    if (this._codeOf(answer) !== '0' || typeof subid !== 'string' || subid === '') {
      throw this._failureOf(answer, 'send');
    }
    // One answer for the whole request: LabsMobile says nothing about a single recipient.
    return { batchId: subid, results: wire.to.map((to) => ({ to, isAccepted: true })) };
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
    const code = this._codeOf(this._answerOf(e.sensitive['body']));
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    // 402 is the missing credit, without a JSON code too.
    return status === 402 ? SmsQuotaError : this.classOfStatus(status);
  }

  /** The result code of an error answer, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code =
      e instanceof BaseError ? this._codeOf(this._answerOf(e.sensitive['body'])) : undefined;
    return code === '0' ? undefined : code;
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
      // The API takes a text; its `parameters` are no template.
      refuse('template');
    }
    if (wire.to.length > SMS_LABSMOBILE_MAX_RECIPIENTS) {
      refuse('to');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      refuse('validity');
    }
  }

  /**
   * The body of the send: numbers without `+`, `scheduled` in GMT, `ucs2` and `long` from the
   * count of the base, the reference as the `label`.
   */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { callbackUrl } = this.resolved();
    const { from, sendAt, reference, counted } = wire;
    return {
      message: wire.text ?? '',
      recipient: wire.to.map((to) => ({ msisdn: this._numberOf(to) })),
      ...(from === undefined ? {} : { tpoa: this._numberOf(from.value) }),
      ...(sendAt === undefined ? {} : { scheduled: this._scheduledOf(sendAt) }),
      ...(counted?.encoding === 'ucs-2' ? { ucs2: 1 } : {}),
      ...((counted?.segments ?? 1) > 1 ? { long: 1 } : {}),
      ...(reference === undefined || reference.length > MAX_LABEL_LENGTH
        ? {}
        : { label: reference }),
      ...(callbackUrl === undefined ? {} : { ackurl: callbackUrl }),
    };
  }

  /** The error of an answer that is no success (also a `200`): the class of its code. */
  private _failureOf(answer: LabsmobileAnswer | undefined, op: string): BaseError {
    const code = this._codeOf(answer);
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined || code === '0' ? {} : { reason: code }),
      $sensitive: { body: answer },
    });
  }

  /** The JSON object of an answer, also of one sent as a text; `undefined` for anything else. */
  private _answerOf(body: unknown): LabsmobileAnswer | undefined {
    let value = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
  }

  /** The `code` of an answer as text (LabsMobile sends `"0"`, its docs say integer). */
  private _codeOf(answer: LabsmobileAnswer | undefined): string | undefined {
    const code = answer?.code;
    return typeof code === 'number' || (typeof code === 'string' && code !== '')
      ? String(code)
      : undefined;
  }

  /** A number or a sender as LabsMobile takes it: without `+`. */
  private _numberOf(value: string): string {
    return value.replace(/^\+/, '');
  }

  /** `scheduled`: `YYYY-MM-DD HH:MM:SS` in GMT, rounded up to the second, so never early. */
  private _scheduledOf(sendAt: Date): string {
    const time = new Date(Math.ceil(sendAt.getTime() / SECOND_MS) * SECOND_MS);
    return time.toISOString().slice(0, 19).replace('T', ' ');
  }

  /** The `timestamp` of a report (GMT) in ISO 8601; `undefined` for another form. */
  private _timeOf(timestamp: string): string | undefined {
    const parts = TIMESTAMP.exec(timestamp);
    const time = parts === null ? NaN : Date.parse(`${parts[1] ?? ''}T${parts[2] ?? ''}Z`);
    return Number.isNaN(time) ? undefined : new Date(time).toISOString();
  }
}
