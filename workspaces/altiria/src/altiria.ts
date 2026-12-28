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
  SMS_ALTIRIA_BASE_URL,
  SmsAltiriaConfig,
  type SmsAltiriaOptions,
} from './config/altiria.config.ts';

/** The setup of `SmsAltiria`: `.configure(...)`, `.attach()`. */
export class SmsAltiriaSetup extends SmsSetup<SmsAltiria, SmsAltiriaOptions> {}

/** The most parts of one message (`parts`, error 110 above). */
const MAX_PARTS = 15;

/** A second, the unit of `scheduleDate` and `expirationDate`. */
const SECOND_MS = 1000;

/** The reason of a recipient the answer says nothing about. */
const UNANSWERED = 'not-answered';

/** The fields of a report the driver asks for: Altiria fills in its escapes. */
const REPORT_FIELDS = 'id=%i&phone=%P&status=%s';

/** An object of an answer. */
type AltiriaObject = Readonly<Record<string, unknown>>;

/** The classes of Altiria's error codes; another one takes the class of its status. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '101': SmsProviderError, // an internal database error
  '102': SmsInvalidNumberError, // no valid recipients
  '103': SmsAuthenticationError, // the username or password is unknown
  '104': SmsRejectedError, // no text
  '105': SmsRejectedError, // a text too long for its parts
  '106': SmsRejectedError, // no sender
  '107': SmsRejectedError, // a sender that is too long
  '108': SmsRejectedError, // an invalid time to send at
  '109': SmsRejectedError, // an incorrect notification address
  '110': SmsRejectedError, // too many parts
  '111': SmsQuotaError, // not enough credits
  '112': SmsAuthenticationError, // the address of the caller is not allowed
  '113': SmsRejectedError, // an invalid encoding
  '115': SmsRejectedError, // the sender is not verified
  '119': SmsRejectedError, // an invalid expiration date
  '121': SmsRejectedError, // an invalid scheduled date
  '125': SmsRejectedError, // an invalid JSON
  '422': SmsRejectedError, // an input validation error
};

/** The statuses of a delivery report of a message (`%s` of `notificationUrl`). */
const STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  ACCEPTD: 'sent',
  DELIVRD: 'delivered',
  EXPIRED: 'expired',
  UNDELIV: 'failed',
  DELETED: 'failed',
  REJECTD: 'rejected',
  UNKNOWN: 'unknown',
  RECEIVED: 'unknown', // listed without a meaning
};

/** The events of the account's event notifications that say where an SMS stands. */
const EVENTS: Readonly<Record<string, SmsReportStatus>> = {
  sent: 'sent',
  delivered: 'delivered',
  undelivered: 'failed',
  expired: 'expired',
  rejected: 'rejected',
};

/** The statuses of a report that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/**
 * Altiria over its REST API (`POST https://api.altiria.com/api/rest/sms`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: one request to every recipient, the API key in `X-Api-Key` or
 * Basic of the username and the API password. `SmsAltiria.configure(SMS_ALTIRIA_CONFIG)` reads
 * `SMS_ALTIRIA_*`, `.configure({ apiKey, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Altiria answers a result, an id and the parts per recipient. A sender is required; templates are
 * refused, a reference and tags dropped. Opening makes no call; `ping` reads the account.
 */
export class SmsAltiria extends SmsBase<HttpClient, SmsAltiriaOptions> {
  /** The setup of an Altiria connection; `main` without a name. */
  static create(name?: string): SmsAltiriaSetup {
    return new SmsAltiriaSetup(
      name,
      (settings, n, _library, hooks) => new SmsAltiria(n, settings, hooks),
      SmsAltiriaConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsAltiriaOptions, SmsAltiriaOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('altiria', name, settings, undefined, hooks);
  }

  /**
   * A delivery report, checked by the secret of its address (`reportSecret`, the query parameter
   * `secret`), since Altiria signs none: the GET of a message's `notificationUrl` (`id`, `phone`
   * and `status`, the fields the driver asks for), or the form POST of the account's event
   * notifications (`id`, `channel`, `event`), whose events of another channel and those that say
   * nothing about the delivery (`clicked`, `unsubscribed`) are skipped. A long message may get a
   * report per part, each with the same `messageId`.
   * @see https://apidocs.altiria.com/es/#sms
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    if (wire.body.trim() !== '') {
      return this._eventsOf(this.reportFormOf(wire));
    }
    const query = new URL(wire.url ?? '', 'http://report.invalid').searchParams;
    const messageId = query.get('id')?.trim() ?? '';
    if (messageId === '') {
      return [];
    }
    const providerStatus = query.get('status')?.trim() ?? '';
    const phone = this._digitsOf(query.get('phone'));
    const report = this._reportOf(
      messageId,
      STATUSES[providerStatus.toUpperCase()] ?? 'unknown',
      providerStatus,
    );
    return [phone === '' ? report : { ...report, to: `+${phone}` }];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsAltiriaOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.altiria.missing-credentials`,
   * `leyyo.sms.altiria.two-credentials`, `leyyo.sms.altiria.callback-escape`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, username, apiPassword, baseUrl, callTimeoutMs } = this.resolved();
    this._checkSetup();
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'altiria',
        baseUrl: baseUrl ?? SMS_ALTIRIA_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        ...(this._has(apiKey)
          ? { signer: () => ({ 'x-api-key': apiKey }) }
          : { basicAuth: { user: username ?? '', password: apiPassword ?? '' } }),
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
   * Reads the account (`GET /api/rest/account`), which proves the credentials; it sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('api/rest/account', { signal, retry: false });
    const answer = this._objectOf(body);
    if (answer === undefined || 'error' in answer) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post('api/rest/sms', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const answer = this._objectOf(body);
    const entries = this._entriesOf(answer?.['result']);
    if (wire.to.every((to) => !entries.has(this._digitsOf(to)))) {
      // An error inside a 2xx, or an answer that names none of the recipients.
      throw this._failureOf(answer, 'send');
    }
    const results = wire.to.map((to) => this._resultOf(to, entries.get(this._digitsOf(to))));
    if (results.every((r) => !r.isAccepted)) {
      throw this._refusalOf(results, answer);
    }
    const batchId = this._textOf(answer?.['sendingId']);
    return { ...(batchId === undefined ? {} : { batchId }), results };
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
    const code = this._codeOf(this._objectOf(e.sensitive['body']));
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    // 402 is the missing credit, without a code too.
    return status === 402 ? SmsQuotaError : this.classOfStatus(status);
  }

  /** The code of an error answer (`102`), the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(this._objectOf(e.sensitive['body'])) : undefined;
  }

  /** One credential, and a callback address without a `%`. */
  private _checkSetup(): void {
    const { apiKey, username, apiPassword, callbackUrl } = this.resolved();
    const params = { connection: this.name, driver: this.tech };
    if (this._has(apiKey) && (this._has(username) || this._has(apiPassword))) {
      throw new DeveloperError(
        'leyyo.sms.altiria.two-credentials',
        'An Altiria connection takes an API key or a username and API password, not both',
        {
          ...params,
          hint: 'The API key goes in the X-Api-Key header, the user as Basic; with both given the driver would have to guess which one is meant.',
          fix: 'Keep SMS_ALTIRIA_API_KEY and unset SMS_ALTIRIA_USERNAME and SMS_ALTIRIA_API_PASSWORD, or the other way round.',
        },
      );
    }
    if (!this._has(apiKey) && !(this._has(username) && this._has(apiPassword))) {
      throw new DeveloperError(
        'leyyo.sms.altiria.missing-credentials',
        'An Altiria connection needs an API key, or the username and the API password of the account',
        {
          ...params,
          hint: 'Altiria takes the API key of the account ("Mi perfil") in X-Api-Key, or Basic of its username and API password (menu "APIs"), which is not the password of the web login. The address the calls come from must be allowed in the account.',
          fix: 'Give SMS_ALTIRIA_API_KEY, or SMS_ALTIRIA_USERNAME and SMS_ALTIRIA_API_PASSWORD.',
        },
      );
    }
    if (callbackUrl?.includes('%') === true) {
      // The address may hold the secret of the reports, so it is not in the error.
      throw new DeveloperError(
        'leyyo.sms.altiria.callback-escape',
        'The callback address of an Altiria connection holds a %',
        {
          ...params,
          hint: 'Altiria replaces % and a letter in the address of the delivery reports by a field of the report (%s, %P, %C), so a percent-encoded character of the address would be changed.',
          fix: 'Give SMS_ALTIRIA_CALLBACK_URL without a %: a secret of letters and digits, and no fields of your own; the driver adds the ones it reads.',
        },
      );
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
      // The SMS endpoint takes a text.
      refuse('template');
    }
    if (wire.from === undefined) {
      // `from` is mandatory.
      refuse('from');
    }
    if ((wire.counted?.segments ?? 1) > MAX_PARTS) {
      refuse('text');
    }
  }

  /**
   * The body of the send: numbers without `+`, the encoding and the parts from the count of the
   * base, the times in UTC (`YYYYMMDDHHMMSS`), the validity counted from the time to send at.
   */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { callbackUrl } = this.resolved();
    const { from, sendAt, validityMs, counted } = wire;
    return {
      to: wire.to.map((to) => this._digitsOf(to)),
      from: from?.kind === 'phone' ? this._digitsOf(from.value) : from?.value,
      message: wire.text ?? '',
      encoding: counted?.encoding === 'ucs-2' ? 'utf-16' : 'gsm',
      parts: counted?.segments ?? 1,
      ...(sendAt === undefined ? {} : { scheduleDate: this._stampOf(sendAt.getTime()) }),
      ...(validityMs === undefined
        ? {}
        : { expirationDate: this._stampOf((sendAt?.getTime() ?? Date.now()) + validityMs) }),
      ...(callbackUrl === undefined
        ? {}
        : {
            notificationUrl: `${callbackUrl}${callbackUrl.includes('?') ? '&' : '?'}${REPORT_FIELDS}`,
          }),
    };
  }

  /** The results of an answer by the digits of their number; an accepted one wins over another. */
  private _entriesOf(result: unknown): ReadonlyMap<string, AltiriaObject> {
    const entries = new Map<string, AltiriaObject>();
    for (const item of Array.isArray(result) ? (result as readonly unknown[]) : []) {
      const entry = this._objectOf(item);
      const number = this._digitsOf(entry?.['to']);
      if (entry !== undefined && number !== '' && entries.get(number)?.['accepted'] !== true) {
        entries.set(number, entry);
      }
    }
    return entries;
  }

  /** The result of one recipient; one the answer leaves out is not taken for accepted. */
  private _resultOf(to: string, entry: AltiriaObject | undefined): SmsRecipientResult {
    if (entry?.['accepted'] !== true) {
      const reason = entry === undefined ? UNANSWERED : this._codeOf(entry);
      return { to, isAccepted: false, ...(reason === undefined ? {} : { reason }) };
    }
    const messageId = this._textOf(entry['id']);
    const parts = Number(entry['parts']);
    return {
      to,
      isAccepted: true,
      ...(messageId === undefined ? {} : { messageId }),
      ...(Number.isInteger(parts) && parts > 0 ? { segments: parts } : {}),
    };
  }

  /**
   * The error of a send that took no recipient: the class of the first code; a recipient without
   * an answer may have got the message, so then it is a `SmsProviderError`.
   */
  private _refusalOf(
    results: readonly SmsRecipientResult[],
    answer: AltiriaObject | undefined,
  ): BaseError {
    const reasons = results.map((r) => r.reason);
    const reason = reasons.includes(UNANSWERED) ? UNANSWERED : reasons.find((r) => r !== undefined);
    const cls =
      reason === UNANSWERED
        ? SmsProviderError
        : ((reason === undefined ? undefined : CODES[reason]) ?? SmsRejectedError);
    return this._errorOf(cls, 'send', reason, answer);
  }

  /** The error of an answer without results (also a `2xx`): the class of its code. */
  private _failureOf(answer: AltiriaObject | undefined, op: string): BaseError {
    const code = this._codeOf(answer);
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return this._errorOf(cls, op, code, answer);
  }

  /** An error with its reason, the answer in its sensitive params. */
  private _errorOf(
    cls: SmsErrorClass,
    op: string,
    reason: string | undefined,
    body: AltiriaObject | undefined,
  ): BaseError {
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(reason === undefined ? {} : { reason }),
      $sensitive: { body },
    });
  }

  /** The `error.code` of an answer or of a recipient's result. */
  private _codeOf(answer: AltiriaObject | undefined): string | undefined {
    return this._textOf(this._objectOf(answer?.['error'])?.['code']);
  }

  /** A JSON object, also one sent as a text; `undefined` for anything else. */
  private _objectOf(given: unknown): AltiriaObject | undefined {
    let value = given instanceof Uint8Array ? new TextDecoder().decode(given) : given;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as AltiriaObject)
      : undefined;
  }

  /** The report of an event notification of the SMS channel; none for any other event. */
  private _eventsOf(fields: Readonly<Record<string, string>>): readonly SmsReport[] {
    const messageId = fields['id']?.trim() ?? '';
    const event = fields['event']?.trim() ?? '';
    const status = EVENTS[event];
    return messageId === '' || fields['channel'] !== 'sms' || status === undefined
      ? []
      : [this._reportOf(messageId, status, event)];
  }

  /** A report without its number: the provider's status is the reason of a failure. */
  private _reportOf(messageId: string, status: SmsReportStatus, providerStatus: string): SmsReport {
    return {
      messageId,
      status,
      providerStatus,
      ...(ON_THE_WAY.includes(status) || providerStatus === '' ? {} : { reason: providerStatus }),
    };
  }

  /** A text or a number as text; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    return typeof value === 'number' || (typeof value === 'string' && value !== '')
      ? String(value)
      : undefined;
  }

  /** The digits of a number (`+44 7700...`, `447700...`), as Altiria takes and answers it. */
  private _digitsOf(value: unknown): string {
    return (this._textOf(value) ?? '').replace(/\D/g, '');
  }

  /** Whether a credential is given. */
  private _has(value: string | undefined): value is string {
    return value !== undefined && value.trim() !== '';
  }

  /** A time in UTC as `YYYYMMDDHHMMSS`, rounded up to the second, so never early. */
  private _stampOf(time: number): string {
    const date = new Date(Math.ceil(time / SECOND_MS) * SECOND_MS);
    return date.toISOString().slice(0, 19).replace(/\D/g, '');
  }
}
