import { randomUUID } from 'node:crypto';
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
  SMS_CHEAPGLOBALSMS_BASE_URL,
  SmsCheapglobalsmsConfig,
  type SmsCheapglobalsmsOptions,
  type SmsCheapglobalsmsRoute,
} from './config/cheapglobalsms.config.ts';

/** The setup of `SmsCheapglobalsms`: `.configure(...)`, `.attach()`. */
export class SmsCheapglobalsmsSetup extends SmsSetup<SmsCheapglobalsms, SmsCheapglobalsmsOptions> {}

/** A minute, the unit of `send_at`. */
const MINUTE_MS = 60_000;

/** An hour, the offset of the clock `send_at` is written in. */
const HOUR_MS = 60 * MINUTE_MS;

/**
 * The clock `send_at` is written in, UTC+1: the example of the docs. An offset of zero could be read
 * as none given, and then the clock of the sub-account would count.
 */
const TIMEZONE_OFFSET = '+1';

/** The shortest sender. */
const MIN_SENDER = 3;

/** The most digits of a sender that is a number. */
const MAX_SENDER_DIGITS = 14;

/** The values of `route`. */
const ROUTES: Readonly<Record<SmsCheapglobalsmsRoute, string>> = {
  optimal: '0',
  priority: '1',
  'best-pricing': '2',
};

/** CheapGlobalSMS's error codes (`error_code`). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '1': SmsAuthenticationError, // no sub_account
  '2': SmsAuthenticationError, // no sub_account_pass
  '3': SmsRejectedError, // no action
  '4': SmsAuthenticationError, // a wrong sub-account name or password
  '5': SmsAuthenticationError, // the sub-account is disabled
  '6': SmsRejectedError, // an invalid action
  '7': SmsRejectedError, // a missing parameter
  '8': SmsRejectedError, // an incorrect parameter
  '9': SmsRejectedError, // confusing parameters
  '10': SmsProviderError, // no record found
  '11': SmsProviderError, // the operation failed
  '12': SmsQuotaError, // not enough balance
};

/** The text of an error for no credit, which the docs show with the code 1 and list as 12. */
const NO_CREDIT = /insufficient (?:credit|balance)/i;

/** The statuses of CheapGlobalSMS's delivery reports. */
const STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  '2': 'delivered',
  '1': 'sent', // accepted by the network
  '0': 'queued',
  '-1': 'failed',
  '-2': 'rejected',
  '-3': 'expired',
  '-4': 'failed', // undeliverable
};

/** The statuses of a report that are no failure, so they carry no reason. */
const NO_FAILURE: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/** The reason of an answer that does not say what became of the recipient. */
const NOT_ANSWERED = 'not-answered';

/** The reason of a number CheapGlobalSMS could not read (a `total` of 0). */
const NOT_PARSED = 'not-parsed';

/** An answer of the API, or an object in it. */
type Answer = Readonly<Record<string, unknown>>;

/**
 * CheapGlobalSMS over its API v1 (`POST /api_v1/`, `action=send_sms`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: a form body with the name and the password of a sub-account.
 * `SmsCheapglobalsms.configure(SMS_CHEAPGLOBALSMS_CONFIG)` reads `SMS_CHEAPGLOBALSMS_*`,
 * `.configure({ subAccount, password })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * A message goes as one call per recipient (`deliverEach`), since a delivery report names no number.
 * Templates and a validity are refused, a reference and tags dropped. Opening makes no call; `ping`
 * reads the balance of the sub-account.
 */
export class SmsCheapglobalsms extends SmsBase<HttpClient, SmsCheapglobalsmsOptions> {
  /** The setup of a CheapGlobalSMS connection; `main` without a name. */
  static create(name?: string): SmsCheapglobalsmsSetup {
    return new SmsCheapglobalsmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsCheapglobalsms(n, settings, hooks),
      SmsCheapglobalsmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsCheapglobalsmsOptions, SmsCheapglobalsmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('cheapglobalsms', name, settings, undefined, hooks);
  }

  /**
   * The delivery reports of a callback: a form with `result`, a JSON list, checked by the secret of
   * its address (`reportSecret`, the query parameter `secret`), since CheapGlobalSMS signs none. The
   * `messageId` is the id the driver put into the address (`id`), else the `batch_id`.
   * @see https://cheapglobalsms.com/docs/api
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const list = this._jsonOf(this.reportFormOf(wire)['result']);
    if (!Array.isArray(list)) {
      throw this.refuseReport('no JSON list in result');
    }
    const id = this._textOf(
      new URL(wire.url ?? '', 'http://report.invalid').searchParams.get('id') ?? undefined,
    );
    return list.flatMap((given: unknown): SmsReport[] => {
      const item = this._jsonOf(given);
      const messageId = id ?? this._textOf(item?.['batch_id']);
      if (item === undefined || messageId === undefined) {
        return [];
      }
      const providerStatus = this._textOf(item['status']) ?? '';
      const status = STATUSES[providerStatus] ?? 'unknown';
      const reason = this._textOf(item['info']) ?? this._textOf(item['status_msg']);
      return [
        {
          messageId,
          status,
          providerStatus,
          ...(NO_FAILURE.has(status) || reason === undefined ? {} : { reason }),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsCheapglobalsmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.cheapglobalsms.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { subAccount, password, baseUrl, callTimeoutMs } = this.resolved();
    if (!subAccount || subAccount.trim() === '' || !password || password.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.cheapglobalsms.missing-credentials',
        'A CheapGlobalSMS connection needs the name and the password of a sub-account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'CheapGlobalSMS takes the name and the password of a sub-account in the body of every call; a sub-account is made in the CheapGlobalSMS account.',
          fix: 'Give SMS_CHEAPGLOBALSMS_SUB_ACCOUNT and SMS_CHEAPGLOBALSMS_PASSWORD.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'cheapglobalsms',
        baseUrl: baseUrl ?? SMS_CHEAPGLOBALSMS_BASE_URL,
        // A third party: no correlation id, no baggage; the credentials go in the body.
        audience: 'external',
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

  /** Reads the balance of the sub-account (`account_info`), which proves the credentials. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const answer = await this._post(native, { action: 'account_info' }, signal);
    if (this._isFailure(answer) || this._textOf(answer?.['balance']) === undefined) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { callbackUrl } = this.resolved();
    const fields = this._fieldsOf(wire);
    return this.deliverEach(wire, signal, async (to, each) => {
      const id = callbackUrl === undefined ? undefined : randomUUID().replace(/-/g, '');
      const answer = await this._post(
        native,
        {
          ...fields,
          recipients: this._numberOf(to),
          ...(callbackUrl === undefined || id === undefined
            ? {}
            : { callback_url: `${callbackUrl}${callbackUrl.includes('?') ? '&' : '?'}id=${id}` }),
        },
        each,
      );
      return this._resultOf(to, answer, id);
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
    const byCode = this._classOf(this._jsonOf(e.sensitive['body']));
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** CheapGlobalSMS's `error_code`, when it is a known one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code =
      e instanceof BaseError ? this._codeOf(this._jsonOf(e.sensitive['body'])) : undefined;
    return code === undefined || CODES[code] === undefined ? undefined : code;
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    if (wire.template !== undefined) {
      // The API has no templates.
      this._refuse('template');
    }
    if (wire.from !== undefined) {
      const { length } = wire.from.value.replace(/^\+/, '');
      if (length < MIN_SENDER || length > MAX_SENDER_DIGITS) {
        this._refuse('from');
      }
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      this._refuse('validity');
    }
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /** The fields every recipient of a message shares. */
  private _fieldsOf(wire: WireSms): Record<string, string> {
    const { route } = this.resolved();
    const { from, sendAt } = wire;
    return {
      action: 'send_sms',
      message: wire.text ?? '',
      unicode: wire.counted?.encoding === 'ucs-2' ? '1' : '0',
      ...(from === undefined ? {} : { sender_id: from.value.replace(/^\+/, '') }),
      ...(sendAt === undefined
        ? {}
        : { send_at: this._sendAtOf(sendAt), timezone_offset: TIMEZONE_OFFSET }),
      ...(route === undefined ? {} : { route: ROUTES[route] }),
    };
  }

  /** A time as `send_at` takes it: `yyyy-MM-dd HH:mm` on the clock of UTC+1, rounded up. */
  private _sendAtOf(sendAt: Date): string {
    const time = Math.ceil(sendAt.getTime() / MINUTE_MS) * MINUTE_MS + HOUR_MS;
    return new Date(time).toISOString().slice(0, 16).replace('T', ' ');
  }

  /**
   * Posts a form with the credentials of the sub-account, never in the address; answers the JSON of
   * the answer.
   */
  private async _post(
    native: HttpClient,
    fields: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<Answer | undefined> {
    const { subAccount, password } = this.resolved();
    const form = new URLSearchParams({
      sub_account: subAccount,
      sub_account_pass: password,
      ...fields,
    });
    const { body } = await native.post('api_v1/', form.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
      retry: false,
    });
    return this._jsonOf(body);
  }

  /**
   * The result of the one number of a call: its `summary` entry, with its parts (`pages`).
   * @throws {SmsInvalidNumberError} for a number CheapGlobalSMS could not read; the class of an
   * `error`; {SmsProviderError} for an answer that does not say what became of the number.
   */
  private _resultOf(
    to: string,
    answer: Answer | undefined,
    id: string | undefined,
  ): SmsRecipientResult {
    if (answer === undefined || this._isFailure(answer)) {
      throw this._failureOf(answer, 'send');
    }
    const total = this._textOf(answer['total']);
    const summary = this._jsonOf(answer['summary']);
    const entry = this._jsonOf(summary?.[this._numberOf(to)]);
    if (total === '0' && entry === undefined) {
      throw this._errorOf(SmsInvalidNumberError, 'send', NOT_PARSED, answer);
    }
    const batchId = this._textOf(answer['batch_id']);
    const isTaken = entry !== undefined || (summary === undefined && total === '1');
    if (batchId === undefined || !isTaken) {
      throw this._failureOf(answer, 'send');
    }
    const pages = Number(this._textOf(entry?.['pages']));
    return {
      to,
      isAccepted: true,
      messageId: id ?? batchId,
      ...(Number.isInteger(pages) && pages > 0 ? { segments: pages } : {}),
    };
  }

  /** Whether an answer is an error: the key `error`, or a code, is there. */
  private _isFailure(answer: Answer | undefined): boolean {
    return this._textOf(answer?.['error']) !== undefined || this._codeOf(answer) !== undefined;
  }

  /** The class of an error answer; `undefined` for an unknown code or none. */
  private _classOf(answer: Answer | undefined): SmsErrorClass | undefined {
    if (NO_CREDIT.test(this._textOf(answer?.['error']) ?? '')) {
      return SmsQuotaError;
    }
    return CODES[this._codeOf(answer) ?? ''];
  }

  /** The error of an answer that took nothing or cannot be read, also in a `200`. */
  private _failureOf(answer: Answer | undefined, op: string): BaseError {
    const cls = this._classOf(answer) ?? SmsProviderError;
    return this._errorOf(cls, op, this._codeOf(answer) ?? NOT_ANSWERED, answer);
  }

  /** An error of the driver's own, the answer in its sensitive params. */
  private _errorOf(
    cls: SmsErrorClass,
    op: string,
    reason: string,
    answer: Answer | undefined,
  ): BaseError {
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      reason,
      $sensitive: { body: answer },
    });
  }

  /** The `error_code` of an answer: digits only, never another text of it. */
  private _codeOf(answer: Answer | undefined): string | undefined {
    const code = this._textOf(answer?.['error_code']);
    return code !== undefined && /^\d+$/.test(code) ? code : undefined;
  }

  /** A number as CheapGlobalSMS takes it: international, without `+`. */
  private _numberOf(to: string): string {
    return to.replace(/^\+/, '');
  }

  /** A JSON answer as an object, whatever its content type made of it; `undefined` for none. */
  private _jsonOf(body: unknown): Answer | undefined {
    let value = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null ? (value as Answer) : undefined;
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }
}
