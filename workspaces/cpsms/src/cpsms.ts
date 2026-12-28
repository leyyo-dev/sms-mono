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
import { SMS_CPSMS_BASE_URL, SmsCpsmsConfig, type SmsCpsmsOptions } from './config/cpsms.config.ts';

/** The setup of `SmsCpsms`: `.configure(...)`, `.attach()`. */
export class SmsCpsmsSetup extends SmsSetup<SmsCpsms, SmsCpsmsOptions> {}

/** The most parts of a text: 10 (1530 GSM-7 characters, 670 of a Unicode text). */
export const SMS_CPSMS_MAX_PARTS = 10;

/** The longest `reference` CPSMS.dk keeps. */
const MAX_REFERENCE = 32;

/** The `reason` of a recipient the answer names neither as sent nor as failed. */
const NOT_ANSWERED = 'not-answered';

/** CPSMS.dk's error codes (`code` of an error, for the request or for one recipient). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '400': SmsRejectedError, // something is wrong with the request
  '401': SmsAuthenticationError, // the username or the API key
  '402': SmsQuotaError, // not enough SMS points
  '403': SmsAuthenticationError, // the address is not on the account's IP list
  '404': SmsRejectedError, // no such method
  '406': SmsRejectedError, // not acceptable
  '409': SmsInvalidNumberError, // the length of the number and its country code do not match
  '500': SmsProviderError, // an error of the server
};

/** The statuses of CPSMS.dk's delivery reports. */
const CPSMS_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  '1': 'delivered',
  '2': 'failed',
  '4': 'sent', // buffered
  '8': 'failed', // delivery abandoned
};

/** An error of an answer: its code, and its number when it is about one recipient. */
interface CpsmsFailure {
  readonly code: string | undefined;
  readonly number: string | undefined;
}

/** Decodes an answer that came as bytes (a content type that is no text). */
const DECODER = new TextDecoder();

/**
 * CPSMS.dk over its HTTP API (`POST /v2/send`), through `HttpClient` of `@leyyo/http`, without an
 * SDK: one request to every recipient, Basic of the account's username and API key.
 * `SmsCpsms.configure(SMS_CPSMS_CONFIG)` reads `SMS_CPSMS_*`, `.configure({ username, apiKey })`
 * takes the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * CPSMS.dk answers the parts or an error per recipient and no id: the driver gives every send an
 * id of its own, the `messageId` of the send and of its delivery reports. Templates and a validity
 * are refused, tags dropped. Opening makes no call; `ping` reads the SMS points of the account.
 */
export class SmsCpsms extends SmsBase<HttpClient, SmsCpsmsOptions> {
  /** The setup of a CPSMS.dk connection; `main` without a name. */
  static create(name?: string): SmsCpsmsSetup {
    return new SmsCpsmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsCpsms(n, settings, hooks),
      SmsCpsmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsCpsmsOptions, SmsCpsmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('cpsms', name, settings, undefined, hooks);
  }

  /**
   * A delivery report: a GET of the callback address with `status` and `receiver` in its query,
   * checked by the secret of the address (`reportSecret`, the query parameter `secret`), since
   * CPSMS.dk signs no report. The `messageId` is the id of the send, which the driver put into the
   * address (`id`); a report is told apart by its `to`. One report per call.
   * @see https://api.cpsms.dk/documentation/index.html
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    // CPSMS.dk documents that it appends `?status=...`: a second `?` is read as `&`.
    const [path = '', ...query] = (wire.url ?? '').split('?');
    const url = `${path}?${query.join('&')}`;
    this.checkReportSecret({ ...wire, url }, this.resolved().reportSecret);
    const fields = new URL(url, 'http://report.invalid').searchParams;
    const messageId = fields.get('id')?.trim() ?? '';
    if (messageId === '') {
      return [];
    }
    const providerStatus = fields.get('status')?.trim() ?? '';
    const status = CPSMS_STATUSES[providerStatus] ?? 'unknown';
    const receiver = this._numberOf(fields.get('receiver') ?? '');
    return [
      {
        messageId,
        ...(receiver === '' ? {} : { to: `+${receiver}` }),
        status,
        providerStatus,
        ...(status === 'failed' ? { reason: providerStatus } : {}),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsCpsmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.cpsms.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || username.trim() === '' || !apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.cpsms.missing-credentials',
        'A CPSMS.dk connection needs the username and an API key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'CPSMS.dk takes the username of the account and an API key, made under "INDSTILLINGER -> API", as Basic of every call.',
          fix: 'Give SMS_CPSMS_USERNAME and SMS_CPSMS_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'cpsms',
        baseUrl: baseUrl ?? SMS_CPSMS_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user: username, password: apiKey },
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
   * Reads the SMS points of the account (`GET /v2/creditvalue`), which proves the credentials; it
   * sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('v2/creditvalue', { signal, retry: false });
    if (this._textOf(this._jsonOf(body)?.['credit']) === undefined) {
      throw this._failureOf(this._failuresOf(body), 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const id = randomUUID().replace(/-/g, '');
    const { body } = await native.post('v2/send', this._bodyOf(wire, id), {
      signal,
      retry: false,
    });
    const failures = this._failuresOf(body);
    const sent = this._sentNumbersOf(body);
    const results = wire.to.map((to) => this._resultOf(to, sent, failures));
    if (results.every((r) => !r.isAccepted)) {
      // A recipient the answer leaves out may have got the message: never told as refused.
      const isUnclear = results.some((r) => r.reason === NOT_ANSWERED);
      throw this._failureOf(isUnclear ? [] : failures, 'send');
    }
    return { batchId: id, results };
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
    const failures = this._failuresOf(e.sensitive['body']);
    if (failures.some((f) => f.code !== undefined && CODES[f.code] !== undefined)) {
      return this._classOf(failures);
    }
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    // The documented codes are statuses too (402: no points left).
    return CODES[String(status)] ?? this.classOfStatus(status);
  }

  /** CPSMS.dk's code of an error answer, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code =
      e instanceof BaseError ? this._failuresOf(e.sensitive['body'])[0]?.code : undefined;
    return code === undefined || CODES[code] === undefined ? undefined : code;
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
      // The API has no templates; the text is sent as it is.
      refuse('template');
    }
    if ((wire.counted?.segments ?? 0) > SMS_CPSMS_MAX_PARTS) {
      // CPSMS.dk would shorten it.
      refuse('text');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      refuse('validity');
    }
  }

  /**
   * The body of `POST /v2/send`: one text to every recipient, and the given fields. The time to
   * send at is rounded up to the second, so never early.
   */
  private _bodyOf(wire: WireSms, id: string): Record<string, unknown> {
    const { callbackUrl } = this.resolved();
    const { from, sendAt, reference } = wire;
    return {
      to: wire.to.map((to) => this._numberOf(to)),
      message: wire.text ?? '',
      // In the GSM format CPSMS.dk removes the characters it cannot send.
      format: wire.counted?.encoding === 'ucs-2' ? 'UNICODE' : 'GSM',
      reference: reference === undefined || reference.length > MAX_REFERENCE ? id : reference,
      ...(from === undefined
        ? {}
        : { from: from.kind === 'phone' ? this._numberOf(from.value) : from.value }),
      ...(sendAt === undefined ? {} : { timestamp: Math.ceil(sendAt.getTime() / 1000) }),
      ...(callbackUrl === undefined
        ? {}
        : { dlr_url: `${callbackUrl}${callbackUrl.includes('?') ? '&' : '?'}id=${id}` }),
    };
  }

  /**
   * The result of one recipient, by its number: accepted when the answer names it as sent (also
   * when it names it twice), else refused with the code of its error, or of the error of the whole
   * request.
   */
  private _resultOf(
    to: string,
    sent: ReadonlyMap<string, number | undefined>,
    failures: readonly CpsmsFailure[],
  ): SmsRecipientResult {
    const number = this._numberOf(to);
    if (sent.has(number)) {
      const segments = sent.get(number);
      return { to, isAccepted: true, ...(segments === undefined ? {} : { segments }) };
    }
    const failure =
      failures.find((f) => f.number === number) ?? failures.find((f) => f.number === undefined);
    return { to, isAccepted: false, reason: failure?.code ?? NOT_ANSWERED };
  }

  /** The numbers an answer names as sent, with their parts (`smsAmount`). */
  private _sentNumbersOf(body: unknown): ReadonlyMap<string, number | undefined> {
    const sent = new Map<string, number | undefined>();
    for (const item of this._itemsOf(this._jsonOf(body)?.['success'])) {
      const number = this._numberOf(this._textOf(item['to']) ?? '');
      const parts = Number(item['smsAmount']);
      if (number !== '' && !sent.has(number)) {
        sent.set(number, Number.isInteger(parts) && parts > 0 ? parts : undefined);
      }
    }
    return sent;
  }

  /** The errors of an answer: `error` is one object, or a list with one per number. */
  private _failuresOf(body: unknown): readonly CpsmsFailure[] {
    return this._itemsOf(this._jsonOf(body)?.['error']).map((item) => {
      const number = this._numberOf(this._textOf(item['to']) ?? '');
      return { code: this._textOf(item['code']), number: number === '' ? undefined : number };
    });
  }

  /** The error of an answer in which nothing was sent, its first code as `reason`. */
  private _failureOf(failures: readonly CpsmsFailure[], op: string): BaseError {
    const reason = failures[0]?.code;
    return new (this._classOf(failures))({
      connection: this.name,
      driver: this.tech,
      op,
      ...(reason === undefined ? {} : { reason }),
    });
  }

  /**
   * The class of the errors of an answer: `SmsProviderError` for none or when one is unknown or of
   * the server (the message may have gone), the class they share, else `SmsRejectedError`.
   */
  private _classOf(failures: readonly CpsmsFailure[]): SmsErrorClass {
    const classes = new Set(
      failures.map((f) => (f.code === undefined ? undefined : CODES[f.code]) ?? SmsProviderError),
    );
    const [first = SmsProviderError] = classes;
    if (classes.size === 0 || classes.has(SmsProviderError)) {
      return SmsProviderError;
    }
    return classes.size === 1 ? first : SmsRejectedError;
  }

  /** The objects of a field that is one object or a list of them. */
  private _itemsOf(value: unknown): readonly Readonly<Record<string, unknown>>[] {
    const items: readonly unknown[] = Array.isArray(value) ? value : [value];
    return items.filter((i): i is Record<string, unknown> => typeof i === 'object' && i !== null);
  }

  /** A JSON answer as an object, whatever its content type made of it; `undefined` for none. */
  private _jsonOf(body: unknown): Readonly<Record<string, unknown>> | undefined {
    let value = body;
    if (value instanceof Uint8Array) {
      value = DECODER.decode(value);
    }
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

  /** A number in CPSMS.dk's form: the country code and the number, digits only. */
  private _numberOf(value: string): string {
    return value.replace(/\D/g, '');
  }

  /** A code or a text as a string; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  }
}
