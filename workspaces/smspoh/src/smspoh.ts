import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsBase,
  SmsInvalidError,
  SmsProviderError,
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
  SMS_SMSPOH_BASE_URL,
  SmsSmspohConfig,
  type SmsSmspohOptions,
} from './config/smspoh.config.ts';

/** The setup of `SmsSmspoh`: `.configure(...)`, `.attach()`. */
export class SmsSmspohSetup extends SmsSetup<SmsSmspoh, SmsSmspohOptions> {}

/** SMSPoh's statuses, of the answer of a send and of a delivery report, in lower case. */
const STATUSES: ReadonlyMap<string, SmsReportStatus> = new Map([
  ['accepted', 'queued'], // submitted to SMSPoh
  ['sent', 'sent'], // submitted to the network
  ['pending', 'sent'], // submitted to the operator, which has not delivered it yet
  ['delivered', 'delivered'],
  // Not in the table of the statuses, but the one its examples show for a finished message.
  ['success', 'delivered'],
  ['rejected', 'rejected'],
  ['failed', 'failed'],
  ['undelivered', 'failed'],
  ['error', 'failed'], // an error of the operator; the message could not be sent
  ['expired', 'expired'],
]);

/** The statuses of a message that is on its way. */
const ON_THE_WAY: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/** A MySQL date and time: `2024-12-23 00:00:00`. */
const DATE_TIME = /^(\d{4}-\d\d-\d\d)\s+(\d\d:\d\d:\d\d)$/;

/** The offset of the times of a report: Myanmar's, GMT+6:30. */
const OFFSET = '+06:30';

/** The reason of an answer that does not say what became of the message. */
const NOT_ANSWERED = 'not-answered';

/** An answer of the API, or an object in it. */
type Answer = Readonly<Record<string, unknown>>;

/**
 * SMSPoh (Myanmar) over its REST API v3 (`POST /api/rest/send`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: the API key and the API secret as Basic.
 * `SmsSmspoh.configure(SMS_SMSPOH_CONFIG)` reads `SMS_SMSPOH_*`,
 * `.configure({ apiKey, apiSecret, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Every message needs a sender ID. One call per recipient (`deliverEach`), as only the call for one
 * number documents every field the driver sends. The reference goes as `clientReference`; templates,
 * send times and validities are refused, tags dropped. Opening makes no call; `ping` reads the
 * balance.
 */
export class SmsSmspoh extends SmsBase<HttpClient, SmsSmspohOptions> {
  /** The setup of an SMSPoh connection; `main` without a name. */
  static create(name?: string): SmsSmspohSetup {
    return new SmsSmspohSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmspoh(n, settings, hooks),
      SmsSmspohConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmspohOptions, SmsSmspohOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smspoh', name, settings, undefined, hooks);
  }

  /**
   * A delivery report: a POST with `messageId`, `to`, `status` and `updatedAt` (GMT+6:30), checked
   * by the secret of its address (`reportSecret`, the query parameter `secret`), since SMSPoh signs
   * no report. SMSPoh names them POST fields but shows them in the address, so both are read, a
   * field of the body first. One report per call.
   * @see https://smspoh.com/developers/restful-sms-api-specification
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    // The example appends `?messageId=...`: a second `?`, in an address with a query, is read as `&`.
    const [path = '', ...query] = (wire.url ?? '').split('?');
    const url = `${path}?${query.join('&')}`;
    this.checkReportSecret({ ...wire, url }, this.resolved().reportSecret);
    const inAddress = new URL(url, 'http://report.invalid').searchParams;
    const inBody: Answer = wire.body.trimStart().startsWith('{')
      ? this.reportJsonOf(wire)
      : this.reportFormOf(wire);
    const field = (name: string): string | undefined =>
      this._textOf(inBody[name]) ?? this._textOf(inAddress.get(name));
    const messageId = field('messageId');
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = field('status') ?? '';
    const status = STATUSES.get(providerStatus.toLowerCase()) ?? 'unknown';
    const number = this._digitsOf(field('to'));
    const at = this._isoOf(field('updatedAt'));
    return [
      {
        messageId,
        ...(number === '' ? {} : { to: `+${number}` }),
        status,
        providerStatus,
        ...(ON_THE_WAY.has(status) || status === 'unknown' ? {} : { reason: providerStatus }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmspohOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smspoh.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, apiSecret, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || apiKey.trim() === '' || !apiSecret || apiSecret.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smspoh.missing-credentials',
        'An SMSPoh connection needs the API key and the API secret of an API v3 credential',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMSPoh takes the API key and the API secret as the username and the password of Basic; they are made under "Accounts & Security", "API Credentials" of the dashboard at v3.smspoh.com, and those of the older API do not work.',
          fix: 'Give SMS_SMSPOH_API_KEY and SMS_SMSPOH_API_SECRET.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smspoh',
        baseUrl: baseUrl ?? SMS_SMSPOH_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user: apiKey.trim(), password: apiSecret.trim() },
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
   * Reads the balance of the account (`GET /account/get-balance`), which proves the credentials; it
   * sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('account/get-balance', { signal, retry: false });
    const answer = this._jsonOf(body);
    if (this._textOf(answer?.['balance']) === undefined) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const fields = this._fieldsOf(wire);
    return this.deliverEach(wire, signal, async (to, each) => {
      // E.164 with its `+`: taken for Myanmar (`+959`), asked for other countries.
      const { body } = await native.post('send', { to, ...fields }, { signal: each, retry: false });
      return this._resultOf(to, this._jsonOf(body));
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
    // SMSPoh documents no codes (`code` is always 0), only the status.
    const status = e instanceof BaseError ? e.params['status'] : undefined;
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * The fields every recipient of a message shares.
   * @throws {SmsInvalidError} with the `field`, for what the API cannot take.
   */
  private _fieldsOf(wire: WireSms): Answer {
    const { from, reference } = wire;
    const { encryptKey, isTest, callbackUrl } = this.resolved();
    if (wire.template !== undefined) {
      // The API has no templates.
      return this._refuse('template');
    }
    if (from === undefined) {
      return this._refuse('from');
    }
    if (wire.sendAt !== undefined) {
      // `scheduledAt` names no time zone.
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      this._refuse('validity');
    }
    return {
      message: wire.text ?? '',
      // A numeric sender ID has no `+`.
      from: from.value.replace(/^\+/, ''),
      ...(wire.counted?.encoding === 'ucs-2' ? { unicode: true } : {}),
      ...(reference === undefined ? {} : { clientReference: reference }),
      ...(callbackUrl === undefined ? {} : { deliveryReceiptUrl: callbackUrl }),
      ...(this._isEncrypted(encryptKey) ? { encrypt: 1, encryptKey } : {}),
      ...(isTest === true ? { test: true } : {}),
    };
  }

  /** Whether the options give a key to encrypt with. */
  private _isEncrypted(encryptKey: string | undefined): boolean {
    return encryptKey !== undefined && encryptKey !== '';
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * The result of the one number of a call: its `messageId`, with its parts (`messageCount`).
   * @throws {SmsRejectedError} for a status that says it was not sent; {SmsProviderError} for an
   * unknown one, or an answer without the number or its id (it may have been sent); the class of
   * the `status` of an error in a 2xx.
   */
  private _resultOf(to: string, answer: Answer | undefined): SmsRecipientResult {
    const list = answer?.['messages'];
    const entry = (Array.isArray(list) ? list : [])
      .map((item) => this._jsonOf(item))
      .find((item) => this._digitsOf(this._textOf(item?.['to'])) === to.slice(1));
    if (entry === undefined) {
      throw this._failureOf(answer, 'send');
    }
    const providerStatus = this._textOf(entry['status']) ?? '';
    const status = STATUSES.get(providerStatus.toLowerCase());
    const messageId = this._textOf(entry['messageId']);
    if (status !== undefined && !ON_THE_WAY.has(status)) {
      throw this._errorOf(SmsRejectedError, 'send', providerStatus, answer);
    }
    if (status === undefined || messageId === undefined) {
      throw this._errorOf(SmsProviderError, 'send', NOT_ANSWERED, answer);
    }
    const parts = Number(this._textOf(entry['messageCount']));
    return {
      to,
      isAccepted: true,
      messageId,
      ...(Number.isInteger(parts) && parts > 0 ? { segments: parts } : {}),
    };
  }

  /**
   * The error of a 2xx that is not the documented answer: the class of the `status` in it
   * (`{ name, message, code, status }`), else `SmsProviderError`.
   */
  private _failureOf(answer: Answer | undefined, op: string): BaseError {
    const status = Number(this._textOf(answer?.['status']));
    return Number.isInteger(status) && status >= 400 && status < 600
      ? this._errorOf(this.classOfStatus(status), op, String(status), answer)
      : this._errorOf(SmsProviderError, op, NOT_ANSWERED, answer);
  }

  /**
   * An error of the driver's own, the answer in its sensitive params; without it when the texts are
   * encrypted, as the answer repeats the key.
   */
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
      ...(this._isEncrypted(this.resolved().encryptKey) ? {} : { $sensitive: { body: answer } }),
    });
  }

  /** The digits of a number, a national one of Myanmar (`09...`) with its country code. */
  private _digitsOf(number: string | undefined): string {
    return (number ?? '').replace(/\D/g, '').replace(/^09/, '959');
  }

  /** The ISO time in UTC of a time of a report (GMT+6:30); none for another form. */
  private _isoOf(text: string | undefined): string | undefined {
    const [, day, time] = DATE_TIME.exec(text ?? '') ?? [];
    if (day === undefined || time === undefined) {
      return undefined;
    }
    const at = Date.parse(`${day}T${time}${OFFSET}`);
    return Number.isNaN(at) ? undefined : new Date(at).toISOString();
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
