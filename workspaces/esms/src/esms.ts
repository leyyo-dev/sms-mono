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
import { SMS_ESMS_BASE_URL, SmsEsmsConfig, type SmsEsmsOptions } from './config/esms.config.ts';

/** The setup of `SmsEsms`: `.configure(...)`, `.attach()`. */
export class SmsEsmsSetup extends SmsSetup<SmsEsms, SmsEsmsOptions> {}

/** The path of the send: one customer care SMS (`SmsType` 2) to one number. */
export const SMS_ESMS_SEND_PATH = 'MainService.svc/json/SendMultipleMessage_V4_post_json/';

/** The path of the balance, the free call of `ping`. */
export const SMS_ESMS_BALANCE_PATH = 'MainService.svc/json/GetBalance_json';

/** `SmsType` of a customer care (and OTP) message, the only one the driver sends. */
const CUSTOMER_CARE = '2';

/** `CodeResult` (`CodeResponse` of the balance) of an accepted request. */
const ACCEPTED = '100';

/** The offset of Vietnam's time (UTC+7, no daylight saving), the clock of `SendDate`. */
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

/** The answer of the send: `CodeResult`, `SMSID` when accepted, `ErrorMessage` when not. */
interface EsmsAnswer {
  readonly CodeResult?: unknown;
  readonly CodeResponse?: unknown;
  readonly SMSID?: unknown;
  readonly ErrorMessage?: unknown;
}

/**
 * eSMS's codes of a request it did not accept (`CodeResult`), from its table of error codes; a code
 * not listed is `SmsProviderError`.
 */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  // The phone number is blocked in the system.
  '99': SmsRejectedError,
  // Incorrect ApiKey or SecretKey.
  '101': SmsAuthenticationError,
  // No price list available.
  '102': SmsRejectedError,
  // Not enough balance.
  '103': SmsQuotaError,
  // The brand name does not exist (or is not active).
  '104': SmsRejectedError,
  // Message code not found.
  '105': SmsRejectedError,
  // The phone number is not in a correct format.
  '108': SmsInvalidNumberError,
  // The requested data is incorrect.
  '110': SmsRejectedError,
  // Unsupported message type.
  '118': SmsRejectedError,
  // The list of phone numbers exceeds the limit.
  '120': SmsRejectedError,
  // Duplicate RequestId.
  '124': SmsRejectedError,
  // The IP is not on the account's allowlist.
  '140': SmsAuthenticationError,
  // Wrong customer care template: the text does not match a template registered for the brand.
  '146': SmsRejectedError,
  // Exceeds the TPS of the account.
  '160': SmsQuotaError,
  // The network is not registered (for the brand name).
  '177': SmsRejectedError,
  // The request already exists, being processed.
  '199': SmsRejectedError,
  // An incorrect payload.
  '210': SmsRejectedError,
  // Missing message type.
  '300': SmsRejectedError,
  // Unsupported service type.
  '301': SmsRejectedError,
};

/** The `SendStatus` values of eSMS's callbacks, but 5 (sent), read with its counts. */
const ESMS_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  // Pending approval.
  '1': 'queued',
  // Waiting to send.
  '2': 'queued',
  // Rejected.
  '4': 'rejected',
  // Sent to the operator, waiting for its report.
  '7': 'sent',
};

/** The `TypeId` values of SMS callbacks (promotional, customer care); others are Zalo or Viber. */
const SMS_TYPES: ReadonlySet<string> = new Set(['1', '2']);

/** The statuses of a report that are no failure, so they carry no reason. */
const NO_FAILURE: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/**
 * eSMS (esms.vn, Vietnam) over its customer care SMS API (`POST
 * https://rest.esms.vn/MainService.svc/json/SendMultipleMessage_V4_post_json/`), through
 * `HttpClient` of `@leyyo/http`, without an SDK: a JSON body with the API key and the secret key
 * in it. `SmsEsms.configure(SMS_ESMS_CONFIG)` reads `SMS_ESMS_*`, `.configure({ apiKey, secretKey
 * })` takes the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * The API takes one number per request, so a message goes as one call per recipient
 * (`deliverEach`), each answered by its `SMSID` or a `CodeResult`. The sender is a registered brand
 * name, required; templates and validity are refused, references and tags dropped. Opening makes
 * no call; `ping` reads the balance.
 */
export class SmsEsms extends SmsBase<HttpClient, SmsEsmsOptions> {
  /** The setup of an eSMS connection; `main` without a name. */
  static create(name?: string): SmsEsmsSetup {
    return new SmsEsmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsEsms(n, settings, hooks),
      SmsEsmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsEsmsOptions, SmsEsmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('esms', name, settings, undefined, hooks);
  }

  /**
   * A status callback (an HTTP `GET` with `SMSID`, `SendStatus`, `SendSuccess`, `SendFailed`,
   * `TypeId` and `phonenumber` in the query), checked by the secret of its address
   * (`reportSecret`, the query parameter `secret`), since eSMS signs no callback. The fields are
   * read from the query, or from a form body. `SendStatus` 5 (sent) is `delivered` when
   * `SendSuccess` counts the number, `failed` when only `SendFailed` does, else `sent`. Callbacks
   * of Zalo or Viber messages give none.
   * @see https://developers.esms.vn/en/esms-api/callback-url.md
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const query =
      wire.url === undefined ? undefined : new URL(wire.url, 'http://report.invalid').searchParams;
    const form = this.reportFormOf(wire);
    const field = (name: string): string => query?.get(name) ?? form[name] ?? '';
    const messageId = field('SMSID');
    const type = field('TypeId');
    if (messageId === '' || (type !== '' && !SMS_TYPES.has(type))) {
      return [];
    }
    const providerStatus = field('SendStatus');
    const status = this._statusOf(providerStatus, field('SendSuccess'), field('SendFailed'));
    const to = this._numberOf(field('phonenumber'));
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to }),
        status,
        providerStatus,
        ...(NO_FAILURE.has(status) || providerStatus === '' ? {} : { reason: providerStatus }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsEsmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.esms.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, secretKey, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey.trim() === '' || secretKey === '') {
      throw new DeveloperError(
        'leyyo.sms.esms.missing-credentials',
        'An eSMS connection needs the API key and the secret key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'eSMS takes the API key and the secret key of the account in the body of every call.',
          fix: 'Give SMS_ESMS_API_KEY and SMS_ESMS_SECRET_KEY, from the API settings of the eSMS account.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'esms',
        baseUrl: baseUrl ?? SMS_ESMS_BASE_URL,
        // A third party: no correlation id, no baggage; the credentials go in the body.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: false,
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Reads the balance of the account (`GetBalance_json`), a call that costs nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { apiKey, secretKey } = this.resolved();
    const { body } = await native.post<EsmsAnswer | undefined>(
      SMS_ESMS_BALANCE_PATH,
      { ApiKey: apiKey, SecretKey: secretKey },
      { signal, retry: false },
    );
    if (this._codeOf(body) !== ACCEPTED) {
      throw this._failureOf(body, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const { body } = await native.post<EsmsAnswer | undefined>(
        SMS_ESMS_SEND_PATH,
        this._bodyOf(wire, to),
        { signal: each, retry: false },
      );
      const id = body?.SMSID;
      if (this._codeOf(body) !== ACCEPTED || typeof id !== 'string' || id === '') {
        throw this._failureOf(body, 'send');
      }
      return { to, isAccepted: true, messageId: id };
    });
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const reason = e.params['reason'];
    if (typeof reason === 'string') {
      return reason;
    }
    return this._codeOf(e.sensitive['body']);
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

  /** The code of an answer: `CodeResult` of a send, `CodeResponse` of the balance. */
  private _codeOf(body: unknown): string | undefined {
    if (typeof body !== 'object' || body === null) {
      return undefined;
    }
    const answer = body as EsmsAnswer;
    const code = answer.CodeResult ?? answer.CodeResponse;
    return typeof code === 'string' && code !== ''
      ? code
      : typeof code === 'number'
        ? String(code)
        : undefined;
  }

  /**
   * The error of an answer that was not accepted: the class of its code (`CODES`), else
   * `SmsProviderError`; the code is its `reason`, the answer in its sensitive params.
   */
  private _failureOf(body: EsmsAnswer | undefined, op: string): BaseError {
    const code = this._codeOf(body);
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
      $sensitive: { body },
    });
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.from?.kind !== 'alphanumeric') {
      // `Brandname` is required: a brand name registered with eSMS, never a number.
      refuse('from');
    }
    if (wire.template !== undefined) {
      // The API has no template ids; the text must match a template registered for the brand.
      refuse('template');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      refuse('validity');
    }
  }

  /** The JSON body of one recipient. */
  private _bodyOf(wire: WireSms, to: string): Record<string, string> {
    const { apiKey, secretKey, callbackUrl, sandbox } = this.resolved();
    const fields: Record<string, string | undefined> = {
      ApiKey: apiKey,
      SecretKey: secretKey,
      Content: wire.text ?? '',
      Phone: this._phoneOf(to),
      Brandname: wire.from?.value,
      SmsType: CUSTOMER_CARE,
      IsUnicode: wire.counted?.encoding === 'ucs-2' ? '1' : '0',
      Sandbox: sandbox === true ? '1' : undefined,
      SendDate: wire.sendAt === undefined ? undefined : this._dateOf(wire.sendAt),
      CallbackUrl: callbackUrl,
    };
    return Object.fromEntries(
      Object.entries(fields).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
  }

  /** A Vietnamese number in its national form (`0` and the rest); any other without its `+`. */
  private _phoneOf(to: string): string {
    return to.startsWith('+84') ? `0${to.slice(3)}` : to.slice(1);
  }

  /** `SendDate`: the time on Vietnam's clock, `yyyy-mm-dd hh:MM:ss`. */
  private _dateOf(sendAt: Date): string {
    return new Date(sendAt.getTime() + VIETNAM_OFFSET_MS)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
  }

  /** A number of a callback in E.164: a national `0…` or an `84…` number is Vietnamese. */
  private _numberOf(phone: string): string | undefined {
    if (/^0\d{8,10}$/.test(phone)) {
      return `+84${phone.slice(1)}`;
    }
    if (/^\d{8,15}$/.test(phone)) {
      return `+${phone}`;
    }
    return /^\+\d{8,15}$/.test(phone) ? phone : undefined;
  }

  /** The status of a callback; `SendStatus` 5 read with its counts. */
  private _statusOf(providerStatus: string, success: string, failed: string): SmsReportStatus {
    if (providerStatus !== '5') {
      return ESMS_STATUSES[providerStatus] ?? 'unknown';
    }
    if (Number(success) > 0) {
      return 'delivered';
    }
    return Number(failed) > 0 ? 'failed' : 'sent';
  }
}
