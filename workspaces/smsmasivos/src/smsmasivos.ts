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
  smsSegmentTool,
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
  SMS_SMSMASIVOS_BASE_URL,
  SmsSmsmasivosConfig,
  type SmsSmsmasivosOptions,
} from './config/smsmasivos.config.ts';

/** The setup of `SmsSmsmasivos`: `.configure(...)`, `.attach()`. */
export class SmsSmsmasivosSetup extends SmsSetup<SmsSmsmasivos, SmsSmsmasivosOptions> {}

/** The most recipients of one call (`numbers`; code `sms_15` above it). */
export const SMS_SMSMASIVOS_MAX_RECIPIENTS = 500;

/** The longest text of the documentation, in characters (code `sms_02` above it). */
const MAX_TEXT_LENGTH = 160;

/** The country code of Mexico, the only country the API sends to. */
const MEXICO = '52';

/** A Mexican number in E.164: `+52` and ten digits, without the `1` of the old mobile form. */
const MEXICAN = /^\+52(\d{10})$/;

/** A number of a report: ten digits, or with the country code. */
const REPORTED = /^(?:52)?(\d{10})$/;

/** A second, the unit of `date`. */
const SECOND_MS = 1000;

/** The wall clock of Mexico City, for `date`. */
const MEXICO_CITY = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Mexico_City',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** SMS Masivos's codes of a call that failed (`code`). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  sms_02: SmsRejectedError, // the text is longer than 160 characters
  sms_03: SmsInvalidNumberError, // the numbers are missing or not valid
  sms_04: SmsInvalidNumberError, // a number that does not have ten digits
  sms_06: SmsQuotaError, // not enough credit
  sms_07: SmsQuotaError, // not enough credit
  sms_15: SmsRejectedError, // more than 500 numbers
  sms_16: SmsRejectedError, // a number twice
  auth_01: SmsAuthenticationError, // the API key is not valid
  auth_05: SmsAuthenticationError, // the API key is not valid
  rate_01: SmsQuotaError, // too many calls
  rate_limit_daily: SmsQuotaError, // the calls of the day
};

/** The form of a code, so no other text of an answer gets into a `reason`. */
const CODE = /^[a-z]+(?:_[a-z0-9]+)+$/;

/** The status of an account without credit (`402`), when the answer has no known code. */
const PAYMENT_REQUIRED = 402;

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/** The webhook event of a delivery status; `response` is the reply of a recipient. */
const CONFIRMATION = 'confirmation';

/** The statuses of a delivery report (`status`). */
const STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  '0': 'delivered',
  '1': 'failed', // not delivered
  '2': 'unknown', // disconnected for a while: it may still arrive
  '3': 'expired',
  '4': 'rejected',
  '5': 'unknown',
  '6': 'rejected', // an unknown number
  '7': 'rejected', // a wrong form
  '8': 'failed', // an error
  '9': 'rejected', // phishing
  '10': 'rejected', // on the blacklist
  '11': 'rejected', // a fixed line
  '13': 'unknown', // blocked for a while
};

/** The boundary in the content type of a multipart report, quoted or not. */
const BOUNDARY = /;\s*boundary=(?:"([^"]+)"|([^\s;"]+))/i;

/** The name of a field in the headers of its part. */
const PART_NAME = /^content-disposition:[^\r\n]*;\s*name="?([\w-]+)/im;

/**
 * SMS Masivos (Mexico) over its HTTP API (`POST /sms/send`, JSON), through `HttpClient` of
 * `@leyyo/http`, without an SDK, the API key in the header `apikey`.
 * `SmsSmsmasivos.configure(SMS_SMSMASIVOS_CONFIG)` reads `SMS_SMSMASIVOS_*`,
 * `.configure({ apiKey })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`).
 *
 * One call goes to at most 500 Mexican numbers and is answered with a reference per number. A text
 * has 160 characters, its accents replaced by the API. Templates and validities are refused,
 * references and tags dropped. Opening makes no call; `ping` reads the credit.
 */
export class SmsSmsmasivos extends SmsBase<HttpClient, SmsSmsmasivosOptions> {
  /** The setup of an SMS Masivos connection; `main` without a name. */
  static create(name?: string): SmsSmsmasivosSetup {
    return new SmsSmsmasivosSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsmasivos(n, settings, hooks),
      SmsSmsmasivosConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmsmasivosOptions, SmsSmsmasivosOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsmasivos', name, settings, undefined, hooks);
  }

  /**
   * A delivery report (the fields in the query of a `GET`, or in the form body of a `POST`),
   * checked by the secret of its address (`reportSecret`, the query parameter `secret`), since
   * SMS Masivos signs no call. The `messageId` is `reference`. `date` names no time zone, so it is
   * left out. The reply of a recipient (`type=response`) is no report.
   * @see https://www.smsmasivos.com.mx/blog/webhooks-sms-guia-integracion-tiempo-real
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields = this._reportFieldsOf(wire);
    const type = this._textOf(fields['type']);
    const messageId = this._textOf(fields['reference']);
    if ((type !== '' && type !== CONFIRMATION) || messageId === '') {
      return [];
    }
    const providerStatus = this._textOf(fields['status']);
    const status = STATUSES[providerStatus] ?? 'unknown';
    const number = REPORTED.exec(this._textOf(fields['number']).replace(/^\+/, ''))?.[1];
    return [
      {
        messageId,
        ...(number === undefined ? {} : { to: `+${MEXICO}${number}` }),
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
  protected override transportOf(options: SmsSmsmasivosOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsmasivos.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smsmasivos.missing-credentials',
        'An SMS Masivos connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMS Masivos takes the API key of the account in the header apikey of every call; it is shown in the API settings of the panel.',
          fix: 'Give SMS_SMSMASIVOS_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    const headers = { apikey: apiKey.trim() };
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsmasivos',
        baseUrl: baseUrl ?? SMS_SMSMASIVOS_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => headers,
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
   * Reads the credit of the account (`POST /credits/consult`), which proves the API key; it sends
   * nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.post('credits/consult', undefined, { signal, retry: false });
    const answer = this._objectOf(body);
    if (answer?.['success'] !== true) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const { body } = await native.post('sms/send', this._bodyOf(wire), { signal, retry: false });
    const answer = this._objectOf(body);
    if (answer?.['success'] !== true) {
      // Also with a `200`: the status alone says nothing.
      throw this._failureOf(answer, 'send');
    }
    return { results: this._resultsOf(wire, answer) };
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
    const byCode = CODES[this._codeOf(this._objectOf(e.sensitive['body'])) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    return status === PAYMENT_REQUIRED ? SmsQuotaError : this.classOfStatus(status);
  }

  /** SMS Masivos's code of an error (`sms_07`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(this._objectOf(e.sensitive['body'])) : undefined;
  }

  /**
   * The body of the send: the numbers without the country code in one text, and the given fields.
   * @throws {SmsInvalidError} with the `field`, for what the API cannot take.
   */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { from, sendAt } = wire;
    if (wire.template !== undefined) {
      this._refuse('template');
    }
    if (this._replacedOf(wire.text ?? '') === undefined) {
      this._refuse('text');
    }
    if (from !== undefined && from.kind !== 'alphanumeric') {
      // Only a contracted name; the numbers a message comes from are the provider's.
      this._refuse('from');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    if (wire.to.length > SMS_SMSMASIVOS_MAX_RECIPIENTS) {
      this._refuse('to');
    }
    return {
      message: wire.text ?? '',
      numbers: wire.to.map((to) => this._numberOf(to)).join(','),
      country_code: MEXICO,
      ...(from === undefined ? {} : { sender: from.value }),
      ...(sendAt === undefined ? {} : { date: this._dateOf(sendAt) }),
      ...(this.resolved().sandbox === true ? { sandbox: 1 } : {}),
    };
  }

  /**
   * The text as the API sends it: a letter outside the GSM alphabet without its accent (`á` as
   * `a`). `undefined` for a text the API has no form for, or that is too long.
   */
  private _replacedOf(text: string): string | undefined {
    const replaced = Array.from(text.normalize('NFC'), (c) => {
      if (smsSegmentTool.of(c).encoding === 'gsm-7') {
        return c;
      }
      const [base = ''] = c.normalize('NFD');
      return /^[a-z]$/i.test(base) ? base : c;
    }).join('');
    const { encoding, units } = smsSegmentTool.of(replaced);
    const max = this.resolved().maxTextLength ?? MAX_TEXT_LENGTH;
    return encoding === 'gsm-7' && units <= max ? replaced : undefined;
  }

  /**
   * The ten digits of a Mexican number.
   * @throws {SmsInvalidError} for any other number.
   */
  private _numberOf(to: string): string {
    return MEXICAN.exec(to)?.[1] ?? this._refuse('to');
  }

  /** A time as `date` takes it: `yyyy-MM-dd HH:mm:ss`, rounded up, on the clock of Mexico City. */
  private _dateOf(sendAt: Date): string {
    const parts: Partial<Record<string, string>> = {};
    const time = Math.ceil(sendAt.getTime() / SECOND_MS) * SECOND_MS;
    for (const part of MEXICO_CITY.formatToParts(time)) {
      parts[part.type] = part.value;
    }
    const day = `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}`;
    return `${day} ${parts['hour'] ?? ''}:${parts['minute'] ?? ''}:${parts['second'] ?? ''}`;
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * The result of every recipient, by its number: accepted with its `reference`, or `not-answered`.
   * @throws {SmsProviderError} when the answer names none of them: the messages may have gone.
   */
  private _resultsOf(
    wire: WireSms,
    answer: Readonly<Record<string, unknown>>,
  ): readonly SmsRecipientResult[] {
    const references = this._referencesOf(answer['references']);
    const segments = smsSegmentTool.of(this._replacedOf(wire.text ?? '') ?? '').segments;
    const results = wire.to.map((to): SmsRecipientResult => {
      const messageId = references.get(this._numberOf(to));
      return messageId === undefined
        ? { to, isAccepted: false, reason: NOT_ANSWERED }
        : { to, isAccepted: true, messageId, segments };
    });
    if (!results.some((r) => r.isAccepted)) {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason: NOT_ANSWERED,
        $sensitive: { body: answer },
      });
    }
    return results;
  }

  /** The `reference` of every number of an answer, by its ten digits. */
  private _referencesOf(references: unknown): ReadonlyMap<string, string> {
    const byNumber = new Map<string, string>();
    for (const item of Array.isArray(references) ? (references as readonly unknown[]) : []) {
      const entry = this._objectOf(item);
      const number = REPORTED.exec(this._textOf(entry?.['number']))?.[1];
      const reference = this._textOf(entry?.['reference']);
      if (number !== undefined && reference !== '') {
        byNumber.set(number, reference);
      }
    }
    return byNumber;
  }

  /**
   * The error of an answer that is no success (with a `200`): the class of its code;
   * `SmsProviderError` for an unknown one or none, since the message may have gone.
   */
  private _failureOf(answer: Readonly<Record<string, unknown>> | undefined, op: string): BaseError {
    const code = this._codeOf(answer);
    const cls = CODES[code ?? ''] ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      reason: code ?? NOT_ANSWERED,
      // The words next to the code.
      $sensitive: { body: answer },
    });
  }

  /** The `code` of an answer. */
  private _codeOf(answer: Readonly<Record<string, unknown>> | undefined): string | undefined {
    const code = this._textOf(answer?.['code']);
    return CODE.test(code) ? code : undefined;
  }

  /** A JSON object, whatever form it came in. */
  private _objectOf(body: unknown): Readonly<Record<string, unknown>> | undefined {
    let value = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null
      ? (value as Readonly<Record<string, unknown>>)
      : undefined;
  }

  /** The fields of a report: a multipart form, a url-encoded one, or the query of a `GET`. */
  private _reportFieldsOf(wire: WireReport): Readonly<Record<string, unknown>> {
    if (wire.body.trim() === '') {
      const query = new URL(wire.url ?? '', 'http://report.invalid').searchParams;
      if (!query.has('reference') && !query.has('type')) {
        throw this.refuseReport('neither a body nor fields in the address');
      }
      return Object.fromEntries(query);
    }
    const type = wire.headers['content-type'] ?? '';
    if (!/^multipart\/form-data/i.test(type)) {
      return this.reportFormOf(wire);
    }
    const [, quoted, bare] = BOUNDARY.exec(type) ?? [];
    const boundary = quoted ?? bare;
    if (boundary === undefined) {
      throw this.refuseReport('a multipart body without a boundary');
    }
    return this._partFieldsOf(wire.body, boundary);
  }

  /** The text fields of a multipart body, each once (the first value). */
  private _partFieldsOf(body: string, boundary: string): Readonly<Record<string, string>> {
    const fields: Record<string, string> = {};
    for (const part of body.split(`--${boundary}`)) {
      const end = part.indexOf('\r\n\r\n');
      const name = end < 0 ? undefined : PART_NAME.exec(part.slice(0, end))?.[1];
      if (name !== undefined && !Object.hasOwn(fields, name)) {
        fields[name] = part.slice(end + 4);
      }
    }
    return fields;
  }

  /** A text, or a number as text; empty for anything else. */
  private _textOf(value: unknown): string {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' ? text.trim() : '';
  }
}
