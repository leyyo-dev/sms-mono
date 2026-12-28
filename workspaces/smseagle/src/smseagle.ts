import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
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
} from '@leyyo/http';
import { SmsSmseagleConfig, type SmsSmseagleOptions } from './config/smseagle.config.ts';

/** The setup of `SmsSmseagle`: `.configure(...)`, `.attach()`. */
export class SmsSmseagleSetup extends SmsSetup<SmsSmseagle, SmsSmseagleOptions> {}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The validities the device takes, by their length; it takes no other one. */
const VALIDITIES: ReadonlyMap<number, string> = new Map([
  [5 * MINUTE_MS, '5m'],
  [10 * MINUTE_MS, '10m'],
  [30 * MINUTE_MS, '30m'],
  [HOUR_MS, '1h'],
  [2 * HOUR_MS, '2h'],
  [4 * HOUR_MS, '4h'],
  [12 * HOUR_MS, '12h'],
  [DAY_MS, '1d'],
  [2 * DAY_MS, '2d'],
  [5 * DAY_MS, '5d'],
  [7 * DAY_MS, '1w'],
  [14 * DAY_MS, '2w'],
  [28 * DAY_MS, '4w'],
]);

/** The longest `oid`: a varchar(36). */
const MAX_OID = 36;

/** The settings with a range: the option, its key, its lowest and highest value. */
const RANGES = [
  ['modemNo', 'SMS_SMSEAGLE_MODEM_NO', 1, 8],
  ['priority', 'SMS_SMSEAGLE_PRIORITY', 0, 9],
] as const;

/** The fields of a request that a `400` may name. */
const FIELDS: ReadonlySet<string> = new Set([
  'to',
  'recipients',
  'text',
  'date',
  'encoding',
  'validity',
  'oid',
  'priority',
  'modem_no',
]);

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/**
 * The statuses of a message, in lower case without `_`: the API writes them as `DeliveryOK` and as
 * `delivery_ok`, and the manual does not say which form a webhook has.
 */
const SMSEAGLE_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  queued: 'queued',
  sendingok: 'sent',
  sendingoknoreport: 'sent',
  deliverypending: 'sent',
  deliveryok: 'delivered',
  deliveryfailed: 'failed',
  sendingerror: 'failed',
  error: 'failed',
  // `reserved` has no documented meaning.
  reserved: 'unknown',
  deliveryunknown: 'unknown',
};

/** The statuses of an incoming voice call, which another rule may send to the same address. */
const CALL_STATUSES: ReadonlySet<string> = new Set(['accepted', 'rejected', 'ignored']);

/** The statuses of a report that are no failure, so they carry no reason. */
const NO_FAILURE: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/**
 * SMSEagle, a hardware SMS gateway in the own network, over its API v2
 * (`POST /api/v2/messages/sms`), through `HttpClient` of `@leyyo/http`, without an SDK: a JSON body,
 * the API key in the header `access-token`. `SmsSmseagle.configure(SMS_SMSEAGLE_CONFIG)` reads
 * `SMS_SMSEAGLE_*`, `.configure({ baseUrl, accessToken })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * One call to every recipient, answered per recipient. The device queues a message and sends it
 * from its SIM card, so a sender is refused, like a template and a validity the device does not
 * list; tags are dropped. Only SMS: never Signal, WhatsApp, MMS or e-mail. Opening makes no call;
 * `ping` reads the software version of the device.
 */
export class SmsSmseagle extends SmsBase<HttpClient, SmsSmseagleOptions> {
  /** The setup of an SMSEagle connection; `main` without a name. */
  static create(name?: string): SmsSmseagleSetup {
    return new SmsSmseagleSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmseagle(n, settings, hooks),
      SmsSmseagleConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmseagleOptions, SmsSmseagleOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smseagle', name, settings, undefined, hooks);
  }

  /**
   * A webhook of the device about an outgoing message: the query of a GET, or the JSON or
   * url-encoded body of a POST (`msgid`, `status`, `apikey`, ...), checked by its `apikey`
   * (`reportSecret`), since the device signs none. One without a `status` (the sample of
   * an incoming message) and an incoming call answer no report. `timestamp` is on the clock of the device without a time zone, so `at` is
   * left out; the manual calls `sender` only "Sender number", so there is no `to`.
   * @see https://docs.smseagle.eu/en/docs/7.00/nxs-9700/08-automation.html#webhooks
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    const { reportSecret } = this.resolved();
    if (!reportSecret) {
      throw new DeveloperError(
        'leyyo.sms.smseagle.no-report-secret',
        'The webhooks of an SMSEagle device need an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The device signs no webhook; the "API key of your service" of a webhook rule goes with every request as apikey and keeps forged reports out.',
          fix: 'Set the same value in the webhook rule (Security settings, "API key of your service") and in SMS_SMSEAGLE_REPORT_SECRET (reportSecret).',
        },
      );
    }
    const fields = this._reportFieldsOf(wire);
    // The base compares the `secret` of an address in constant time.
    const secret = new URLSearchParams({ secret: fields.get('apikey') ?? '' }).toString();
    this.checkReportSecret({ ...wire, url: `/?${secret}` }, reportSecret);
    const messageId = fields.get('msgid');
    const providerStatus = fields.get('status');
    if (
      messageId === undefined ||
      providerStatus === undefined ||
      CALL_STATUSES.has(providerStatus.toLowerCase())
    ) {
      return [];
    }
    const status = SMSEAGLE_STATUSES[providerStatus.replace(/_/g, '').toLowerCase()] ?? 'unknown';
    return [
      {
        messageId,
        status,
        providerStatus,
        ...(NO_FAILURE.has(status) ? {} : { reason: providerStatus }),
      },
    ];
  }

  /**
   * The address of the device, for the transport policy of `@leyyo/core` (common-1660): plain
   * `http` to a device of the own network leaves the machine too, so it needs `insecure`.
   */
  protected override transportOf(options: SmsSmseagleOptions): readonly SmsTransport[] {
    return [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smseagle.missing-base-url`,
   * `leyyo.sms.smseagle.missing-credentials`, `leyyo.sms.smseagle.out-of-range`.
   */
  protected open(): Promise<HttpClient> {
    const { baseUrl, accessToken, callTimeoutMs } = this.resolved();
    const params = { connection: this.name, driver: this.tech };
    if (baseUrl.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smseagle.missing-base-url',
        'An SMSEagle connection needs the address of the device',
        {
          ...params,
          hint: 'An SMSEagle gateway is a device in your own network, so the driver has no default address.',
          fix: 'Give SMS_SMSEAGLE_BASE_URL, the address of the web interface of the device (https://sms-gateway.velo.example), without /api/v2.',
        },
      );
    }
    if (accessToken.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smseagle.missing-credentials',
        'An SMSEagle connection needs an API v2 key',
        {
          ...params,
          hint: 'The device takes an API v2 key in the header access-token of every call; it is shown once, when it is made (Settings > API > API v2).',
          fix: 'Give SMS_SMSEAGLE_ACCESS_TOKEN, a key with the permission to send SMS.',
        },
      );
    }
    this._checkRanges();
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smseagle',
        // The API's own documents write the address with and without `/api/v2`; the paths have it.
        baseUrl: baseUrl.trim().replace(/(\/api\/v2)?\/*$/, ''),
        // A device of another vendor: no correlation id, no baggage; only its own key.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ 'access-token': accessToken.trim() }),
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
   * Reads the software version of the device (`GET /api/v2/device/version`), which proves the key;
   * it sends nothing. The key needs the permission for it.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('api/v2/device/version', { signal, retry: false });
    const answer = this._jsonOf(body);
    if (typeof answer !== 'object' || answer === null || !('current_version' in answer)) {
      throw this._failureOf(body, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const { body } = await native.post('api/v2/messages/sms', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const entries = this._entriesOf(body);
    const [only] = entries;
    const results =
      wire.to.length === 1 && entries.length === 1 && only !== undefined
        ? // One recipient, one answer: hers, whatever form the device gave the number.
          wire.to.map((to) => this._resultOf(to, [only]))
        : wire.to.map((to) =>
            this._resultOf(
              to,
              entries.filter((i) => this._digitsOf(i['number']) === this._digitsOf(to)),
            ),
          );
    if (results.every((r) => !r.isAccepted)) {
      // The docs show no refused recipient, so none is told as refused for sure.
      throw this._failureOf(body, 'send', results[0]?.reason);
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
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    return status === 400 && this._fieldOf(e) === 'to'
      ? SmsInvalidNumberError
      : this.classOfStatus(status);
  }

  /** The field a `400` names, `smseagle-<field>`; the device has no codes. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const field =
      e instanceof BaseError && e.params['status'] === 400 ? this._fieldOf(e) : undefined;
    return field === undefined ? undefined : `smseagle-${field}`;
  }

  /** @throws {DeveloperError} `leyyo.sms.smseagle.out-of-range`. */
  private _checkRanges(): void {
    const options = this.resolved();
    for (const [option, key, min, max] of RANGES) {
      const value = options[option];
      if (value !== undefined && !(Number.isInteger(value) && value >= min && value <= max)) {
        throw new DeveloperError(
          'leyyo.sms.smseagle.out-of-range',
          `The ${option} of an SMSEagle connection is a whole number from ${String(min)} to ${String(max)}`,
          {
            connection: this.name,
            driver: this.tech,
            option,
            value,
            hint: 'The device refuses every message with another value.',
            fix: `Give ${key} from ${String(min)} to ${String(max)}, or leave it out.`,
          },
        );
      }
    }
  }

  /**
   * The body of `POST /api/v2/messages/sms`. `date` is the time to send at, rounded up to the
   * second, in UTC.
   * @throws {SmsInvalidError} with the `field`, for what the device cannot take.
   * @see ISO 8601
   */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { modemNo, priority } = this.resolved();
    const { sendAt, validityMs, reference } = wire;
    if (wire.template !== undefined) {
      // The templates of the web interface are not in the API.
      this._refuse('template');
    }
    if (wire.from !== undefined) {
      // A modem sends from the number of its SIM card.
      this._refuse('from');
    }
    const validity = validityMs === undefined ? undefined : VALIDITIES.get(validityMs);
    if (validityMs !== undefined && validity === undefined) {
      this._refuse('validity');
    }
    return {
      to: wire.to,
      text: wire.text ?? '',
      encoding: wire.counted?.encoding === 'ucs-2' ? 'unicode' : 'standard',
      ...(sendAt === undefined ? {} : { date: this._dateOf(sendAt) }),
      ...(validity === undefined ? {} : { validity }),
      ...(reference === undefined || reference.length > MAX_OID ? {} : { oid: reference }),
      ...(priority === undefined ? {} : { priority }),
      ...(modemNo === undefined ? {} : { modem_no: modemNo }),
    };
  }

  /** A time as the device takes it, never earlier: `2027-03-01T09:30:01+00:00`. */
  private _dateOf(at: Date): string {
    const seconds = new Date(Math.ceil(at.getTime() / 1000) * 1000);
    return seconds.toISOString().replace(/\.\d+Z$/, '+00:00');
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * The result of one recipient from its answers: accepted when one says `queued` with an id. The
   * docs list no other status, so any other one is not taken for accepted.
   */
  private _resultOf(
    to: string,
    own: readonly Readonly<Record<string, unknown>>[],
  ): SmsRecipientResult {
    for (const entry of own) {
      const id = Number(entry['id']);
      // The id of a message that was only simulated is 0.
      if (this._statusOf(entry) === 'queued' && Number.isInteger(id) && id > 0) {
        return { to, isAccepted: true, messageId: String(id) };
      }
    }
    const status = own[0] === undefined ? undefined : this._statusOf(own[0]);
    return {
      to,
      isAccepted: false,
      reason: status === undefined || status === 'queued' ? NOT_ANSWERED : `status-${status}`,
    };
  }

  /** The `status` of an answer in lower case, when it is a word; a text stays out of a reason. */
  private _statusOf(entry: Readonly<Record<string, unknown>>): string | undefined {
    const status = entry['status'];
    return typeof status === 'string' && /^[a-z][a-z_-]{0,30}$/i.test(status)
      ? status.toLowerCase()
      : undefined;
  }

  /** The error of an answer with a `200` that took no message: it may have gone. */
  private _failureOf(body: unknown, op: string, reason?: string): BaseError {
    return new SmsProviderError({
      connection: this.name,
      driver: this.tech,
      op,
      ...(reason === undefined ? {} : { reason }),
      $sensitive: { body },
    });
  }

  /** The field an error names: `{ "message": { "to": "This value should not be blank." } }`. */
  private _fieldOf(e: BaseError): string | undefined {
    const answer = this._jsonOf(e.sensitive['body']);
    const message =
      typeof answer === 'object' && answer !== null && 'message' in answer
        ? answer.message
        : undefined;
    if (typeof message !== 'object' || message === null) {
      return undefined;
    }
    // A list may name its item (`to[0]`).
    return Object.keys(message)
      .map((key) => /^\w+/.exec(key)?.[0] ?? '')
      .find((key) => FIELDS.has(key));
  }

  /** The answers of a send, one per recipient. */
  private _entriesOf(body: unknown): readonly Readonly<Record<string, unknown>>[] {
    const answer = this._jsonOf(body);
    return (Array.isArray(answer) ? answer : []).filter(
      (i: unknown): i is Record<string, unknown> => typeof i === 'object' && i !== null,
    );
  }

  /** A JSON answer, whatever content type it came with. */
  private _jsonOf(body: unknown): unknown {
    const text = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof text !== 'string') {
      return text;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  /** The digits of a number, without `+` or `00`. */
  private _digitsOf(value: unknown): string {
    return typeof value === 'string' || typeof value === 'number'
      ? String(value).replace(/\D/g, '').replace(/^00/, '')
      : '';
  }

  /** The parameters of a webhook: the query of its address, then its body, the body winning. */
  private _reportFieldsOf(wire: WireReport): ReadonlyMap<string, string> {
    const fields = new Map<string, string>();
    const put = (key: string, value: unknown): void => {
      const text =
        typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
      if (text !== '') {
        fields.set(key, text);
      }
    };
    if (wire.url !== undefined) {
      for (const [key, value] of new URL(wire.url, 'http://report.invalid').searchParams) {
        put(key, value);
      }
    }
    const body = wire.body.trim();
    if (body !== '') {
      const given = body.startsWith('{') ? this.reportJsonOf(wire) : this.reportFormOf(wire);
      for (const [key, value] of Object.entries(given)) {
        put(key, value);
      }
    }
    return fields;
  }
}
