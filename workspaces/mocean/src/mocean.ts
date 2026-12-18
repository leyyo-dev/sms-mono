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
  type SmsSettings,
  type WireSms,
  type SmsReport,
  type SmsReportStatus,
  type WireReport,
  type SmsTransport,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_MOCEAN_BASE_URL,
  SmsMoceanConfig,
  type SmsMoceanOptions,
} from './config/mocean.config.ts';

/** The values of `mocean-dlr-status` of a delivery report. */
const MOCEAN_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  '1': 'delivered',
  '2': 'failed',
  '3': 'expired',
};

/** The setup of `SmsMocean`: `.configure(...)`, `.attach()`. */
export class SmsMoceanSetup extends SmsSetup<SmsMocean, SmsMoceanOptions> {}

/** The most recipients of one send (`mocean-to`); more is status 27. */
export const SMS_MOCEAN_MAX_RECIPIENTS = 500;

/** One entry of the answer: its status, its recipient, its id, the text of an error. */
interface MoceanMessage {
  readonly status?: unknown;
  readonly receiver?: unknown;
  readonly msgid?: unknown;
  readonly err_msg?: unknown;
}

/** The answer of `POST /rest/2/sms` (`mocean-resp-format=JSON`): an entry per recipient. */
interface MoceanAnswer {
  readonly messages?: unknown;
}

/** The offset of Malaysia time (GMT+8, no daylight saving), the zone of `mocean-schedule`. */
const MALAYSIA_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * The error classes of the non-zero `status` of an entry of the answer (and of the balance).
 * @see https://moceanapi.com/docs/#send-sms
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '1': SmsAuthenticationError, // authorization failed: no SMS was sent
  '2': SmsQuotaError, // insufficient balance
  '4': SmsAuthenticationError, // the destination is not on the account's allowlist
  '5': SmsRejectedError, // the destination is on the blocklist
  '6': SmsInvalidNumberError, // no destination
  '8': SmsAuthenticationError, // the sender id was not found
  '9': SmsRejectedError, // an invalid UDH
  '10': SmsRejectedError, // an invalid mclass
  '17': SmsRejectedError, // an invalid validity
  '19': SmsRejectedError, // an invalid charset or message body
  '20': SmsRejectedError, // headers needed to send are missing
  '23': SmsRejectedError, // an empty text
  '24': SmsProviderError, // an unknown error
  '26': SmsRejectedError, // an invalid schedule
  '27': SmsRejectedError, // too many recipients in one request
  '28': SmsInvalidNumberError, // no valid destination after stripping non-digits
  '29': SmsRejectedError, // the message is too long
  '32': SmsQuotaError, // throttled
  '34': SmsRejectedError, // an unknown request
  '37': SmsRejectedError, // an invalid sender length
  '40': SmsUnavailableError, // under maintenance
  '43': SmsQuotaError, // flooding detected
  '44': SmsAuthenticationError, // an invalid sender id
  '45': SmsProviderError, // a system error
  '48': SmsAuthenticationError, // the sender is blocklisted
  '49': SmsAuthenticationError, // the sender is not on the allowlist
  '50': SmsRejectedError, // inappropriate content
  '65': SmsInvalidNumberError, // the destination was not found
  '69': SmsRejectedError, // an unsupported character
  '70': SmsRejectedError, // an invalid service
  '73': SmsRejectedError, // the destination and the sender are blocklisted
};

/** Decodes an answer that came as bytes (a content type that is no JSON). */
const DECODER = new TextDecoder();

/**
 * MoceanSMS over the Mocean SMS API (`POST https://rest.moceanapi.com/rest/2/sms`), through
 * `HttpClient` of `@leyyo/http`, without the SDK: a form body with every recipient in `mocean-to`,
 * authenticated with an API token (`Authorization: Bearer`) or the API key and secret in the
 * form. `SmsMocean.configure(SMS_MOCEAN_CONFIG)` reads `SMS_MOCEAN_*`, `.configure({ apiToken })`
 * or `.configure({ apiKey, apiSecret })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Mocean answers an entry per recipient (`status`, `receiver`, `msgid`); a recipient with a
 * non-zero status is a refused result. Templates are refused, the reference and tags dropped.
 * Opening makes no call.
 */
export class SmsMocean extends SmsBase<HttpClient, SmsMoceanOptions> {
  /** The setup of a MoceanSMS connection; `main` without a name. */
  static create(name?: string): SmsMoceanSetup {
    return new SmsMoceanSetup(
      name,
      (settings, n, _library, hooks) => new SmsMocean(n, settings, hooks),
      SmsMoceanConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsMoceanOptions, SmsMoceanOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('mocean', name, settings, undefined, hooks);
  }

  /**
   * A delivery report (a `PUT` with a form body), checked by the secret of its address
   * (`reportSecret`, the query parameter `secret`), since Mocean signs no report. `mocean-from` is
   * the recipient (`mocean-to` the sender); `mocean-error-code` other than `000` is the reason.
   * @see https://moceanapi.com/docs/#delivery-report
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields = this.reportFormOf(wire);
    const messageId = fields['mocean-msgid'];
    if (messageId === undefined || messageId === '') {
      return [];
    }
    const providerStatus = fields['mocean-dlr-status'] ?? '';
    const to = fields['mocean-from'];
    const code = fields['mocean-error-code'];
    return [
      {
        messageId,
        ...(to === undefined || to === '' ? {} : { to: to.startsWith('+') ? to : `+${to}` }),
        status: MOCEAN_STATUSES[providerStatus] ?? 'unknown',
        providerStatus,
        ...(code === undefined || code === '' || Number(code) === 0 ? {} : { reason: code }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsMoceanOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.mocean.missing-credentials`,
   * `leyyo.sms.mocean.two-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiToken, apiKey, apiSecret, baseUrl, callTimeoutMs } = this.resolved();
    const hasKey = Boolean(apiKey) || Boolean(apiSecret);
    if (apiToken && hasKey) {
      throw new DeveloperError(
        'leyyo.sms.mocean.two-credentials',
        'A MoceanSMS connection takes an API token or an API key and secret, not both',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The API token goes as Authorization: Bearer, the key and secret in the form of every send; the driver would have to guess which one is meant.',
          fix: 'Keep SMS_MOCEAN_API_TOKEN and unset SMS_MOCEAN_API_KEY and SMS_MOCEAN_API_SECRET, or the other way round.',
        },
      );
    }
    if (!apiToken && (!apiKey || !apiSecret)) {
      throw new DeveloperError(
        'leyyo.sms.mocean.missing-credentials',
        'A MoceanSMS connection needs an API token, or the API key and the API secret',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Mocean authenticates with an API token (Bearer), generated once under API Account of the dashboard, or with the API key and secret of the account.',
          fix: 'Give SMS_MOCEAN_API_TOKEN, or SMS_MOCEAN_API_KEY and SMS_MOCEAN_API_SECRET.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'mocean',
        baseUrl: baseUrl ?? SMS_MOCEAN_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        ...(apiToken
          ? { tokenProvider: () => Promise.resolve(apiToken) }
          : { shouldSendToken: false }),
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
   * Reads the balance (`GET /rest/2/account/balance`), which proves the token; with the key and
   * secret it makes no call, since the balance takes them only in the query string.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    if (!this.resolved().apiToken) {
      signal.throwIfAborted();
      return;
    }
    const { body } = await native.get('rest/2/account/balance', {
      query: { 'mocean-resp-format': 'JSON' },
      signal,
      retry: false,
    });
    const status = this._codeOf(this._jsonOf(body));
    if (status !== undefined && status !== '0') {
      const cls = CODES[status] ?? SmsProviderError;
      throw new cls({
        connection: this.name,
        driver: this.tech,
        op: 'ping',
        reason: `mocean-status-${status}`,
      });
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post<MoceanAnswer | undefined>('rest/2/sms', this._formOf(wire), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
      retry: false,
    });
    const messages = this._jsonOf(body)?.['messages'];
    const answered: readonly MoceanMessage[] = Array.isArray(messages)
      ? (messages as readonly MoceanMessage[])
      : [];
    if (answered.length === 0) {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    const results = wire.to.map((to, i) => this._resultOf(to, this._messageFor(answered, to, i)));
    if (results.every((r) => !r.isAccepted)) {
      // Every recipient refused (status 1 refuses all at once): the class of the first status.
      const reason = results[0]?.reason;
      const cls = CODES[reason?.replace(/^mocean-status-/, '') ?? ''] ?? SmsRejectedError;
      throw new cls({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason,
        $sensitive: { body },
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
    // An error answer may carry Mocean's own status in its body too.
    const code = this._codeOf(this._jsonOf(e.sensitive['body']));
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * What the SMS API cannot take, refused before the call.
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
    if (wire.from === undefined) {
      // `mocean-from` is required: Mocean has no default sender.
      refuse('from');
    }
    if (wire.to.length > SMS_MOCEAN_MAX_RECIPIENTS) {
      refuse('to');
    }
  }

  /**
   * The form of a send: the credentials (key and secret only), the sender, every recipient in
   * `mocean-to`, the text, and the optional fields.
   */
  private _formOf(wire: WireSms): string {
    const { apiToken, apiKey, apiSecret, notifyUrl } = this.resolved();
    const { from, validityMs, sendAt } = wire;
    // An empty address asks for no report.
    const dlrUrl = notifyUrl === '' ? undefined : notifyUrl;
    const fields: Record<string, string | undefined> = {
      'mocean-api-key': apiToken ? undefined : apiKey,
      'mocean-api-secret': apiToken ? undefined : apiSecret,
      'mocean-from': from === undefined ? undefined : this._numberOf(from.value),
      'mocean-to': wire.to.map((to) => this._numberOf(to)).join(','),
      'mocean-text': wire.text,
      'mocean-charset': 'UTF-8',
      'mocean-validity':
        validityMs === undefined ? undefined : String(Math.max(Math.ceil(validityMs / 1000), 1)),
      'mocean-schedule': sendAt === undefined ? undefined : this._malaysia(sendAt),
      'mocean-dlr-mask': dlrUrl === undefined ? undefined : '1',
      'mocean-dlr-url': dlrUrl,
      'mocean-resp-format': 'JSON',
    };
    const form = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      if (value !== undefined) {
        form.append(name, value);
      }
    }
    return form.toString();
  }

  /** The answered entry of a recipient: by its number, else at its position. */
  private _messageFor(
    answered: readonly MoceanMessage[],
    to: string,
    index: number,
  ): MoceanMessage | undefined {
    const number = this._numberOf(to);
    const byNumber = answered.find((m) => m.receiver === number);
    if (byNumber !== undefined) {
      return byNumber;
    }
    // One entry without a receiver (status 1, a refused request) answers for every recipient.
    const [only] = answered;
    return answered.length === 1 && only?.receiver === undefined ? only : answered[index];
  }

  /**
   * The result of one recipient: refused for a non-zero status with `mocean-status-<status>` as
   * `reason`, else its `msgid`.
   */
  private _resultOf(to: string, message: MoceanMessage | undefined): SmsRecipientResult {
    const status = message === undefined ? undefined : this._codeOf({ messages: [message] });
    if (status !== '0') {
      return { to, isAccepted: false, reason: `mocean-status-${status ?? 'missing'}` };
    }
    const id = message?.msgid;
    return {
      to,
      isAccepted: true,
      ...(typeof id === 'string' && id !== '' ? { messageId: id } : {}),
    };
  }

  /**
   * The status of an answer: of its first entry (`messages[0].status`), or its own (`status` of
   * the balance), as text; `undefined` for none.
   */
  private _codeOf(answer: Readonly<Record<string, unknown>> | undefined): string | undefined {
    const messages = answer?.['messages'];
    const first: unknown = Array.isArray(messages) ? messages[0] : answer;
    if (typeof first !== 'object' || first === null || !('status' in first)) {
      return undefined;
    }
    const status = first.status;
    return typeof status === 'number' || typeof status === 'string' ? String(status) : undefined;
  }

  /** A JSON answer as an object, whatever its content type made of it; `undefined` for none. */
  private _jsonOf(body: unknown): Readonly<Record<string, unknown>> | undefined {
    let value: unknown = body;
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
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : undefined;
  }

  /** A number or a numeric sender as Mocean writes it: with its country code, without `+`. */
  private _numberOf(value: string): string {
    return value.startsWith('+') ? value.slice(1) : value;
  }

  /** `mocean-schedule`: `YYYY-MM-DD hh:mm:ss` on the wall clock of Malaysia (GMT+8). */
  private _malaysia(date: Date): string {
    return new Date(date.getTime() + MALAYSIA_OFFSET_MS)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
  }
}
