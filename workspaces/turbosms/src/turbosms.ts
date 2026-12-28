import { createHash, timingSafeEqual } from 'node:crypto';
import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsBase,
  SmsInvalidError,
  SmsProviderError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsReport,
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
  SMS_TURBOSMS_BASE_URL,
  SmsTurbosmsConfig,
  type SmsTurbosmsOptions,
} from './config/turbosms.config.ts';
import {
  CODES,
  HOUR_MS,
  KYIV,
  KYIV_OFFSETS,
  MAX_GSM_UNITS,
  MAX_SCHEDULE_MS,
  MAX_UCS2_UNITS,
  MINUTE_MS,
  PATTERN_ID,
  PATTERN_KEY,
  RECIPIENT_OK,
  REQUEST_OK,
  SMS_EVENT,
  SMS_TURBOSMS_MAX_RECIPIENTS,
  TURBOSMS_STATUSES,
} from './constants.ts';

/** The setup of `SmsTurbosms`: `.configure(...)`, `.attach()`. */
export class SmsTurbosmsSetup extends SmsSetup<SmsTurbosms, SmsTurbosmsOptions> {}

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/** The answer of one recipient in `response_result`. */
interface TurbosmsRecipient {
  readonly phone?: unknown;
  readonly response_code?: unknown;
  readonly message_id?: unknown;
}

/**
 * TurboSMS over its HTTP API (`POST /message/send.json`), through `HttpClient` of `@leyyo/http`,
 * without an SDK: one JSON request to every recipient, the authentication key of the account as
 * Bearer. `SmsTurbosms.configure(SMS_TURBOSMS_CONFIG)` reads `SMS_TURBOSMS_*`,
 * `.configure({ token, from })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * SMS only: the request carries `sms` and never `viber`. TurboSMS answers a code and a message id
 * per recipient, always with HTTP 200. Templates are its registered patterns; a validity is
 * refused, a reference and tags dropped. Opening makes no call; `ping` reads the balance.
 */
export class SmsTurbosms extends SmsBase<HttpClient, SmsTurbosmsOptions> {
  /** The setup of a TurboSMS connection; `main` without a name. */
  static create(name?: string): SmsTurbosmsSetup {
    return new SmsTurbosmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsTurbosms(n, settings, hooks),
      SmsTurbosmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsTurbosmsOptions, SmsTurbosmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('turbosms', name, settings, undefined, hooks);
  }

  /**
   * A webhook event (`id`, `signature`, `type`, `date`, `try`, `data`; JSON, or a form body with
   * `data[...]` fields), checked by its `signature`: the SHA1 of the webhook's secret key
   * (`reportSecret`) followed by the `id`. An event `DLR_SMS_API` answers one report; any other
   * event is checked and answers none.
   * @see https://turbosms.ua/ua/callback.html
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    const event = this._eventOf(wire);
    this._checkSignature(event);
    const data = event['data'];
    if (event['type'] !== SMS_EVENT || typeof data !== 'object' || data === null) {
      return [];
    }
    const fields = data as Readonly<Record<string, unknown>>;
    const messageId = this._textOf(fields['message_id']);
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = this._textOf(fields['status']) ?? '';
    const status = TURBOSMS_STATUSES[providerStatus] ?? 'unknown';
    const code = this._textOf(fields['error_code']);
    const reason = code === undefined || /^0+$/.test(code) ? providerStatus : code;
    const at = this._isoOf(this._textOf(fields['dlr_date']));
    return [
      {
        messageId,
        status,
        providerStatus,
        ...(status === 'delivered' || reason === '' ? {} : { reason }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsTurbosmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.turbosms.missing-token`.
   */
  protected open(): Promise<HttpClient> {
    const { token, baseUrl, callTimeoutMs } = this.resolved();
    if (!token || token.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.turbosms.missing-token',
        'A TurboSMS connection needs the authentication key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'TurboSMS takes the authentication key of the account in the Authorization header of every call; it is made when "HTTP API" is turned on in the API settings of the account.',
          fix: 'Give SMS_TURBOSMS_TOKEN, the authentication key shown in the API settings of the TurboSMS account.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'turbosms',
        baseUrl: baseUrl ?? SMS_TURBOSMS_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider: () => Promise.resolve(token),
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
   * Reads the balance of the account (`GET /user/balance.json`), which proves the key; it sends
   * nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('user/balance.json', {
      signal,
      retry: false,
    });
    if (this._codeOf(body) !== '0') {
      throw this._failureOf(body, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post('message/send.json', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const answer = this._parsedOf(body);
    const code = this._codeOf(answer);
    if (code === undefined || !REQUEST_OK.has(code)) {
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
    const code = this._codeOf(e.sensitive['body']);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** TurboSMS's `response_code` (`305`), when it is a known one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined || CODES[code] === undefined ? undefined : code;
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const { from, template, counted } = wire;
    if (from === undefined ? template === undefined : from.kind === 'phone') {
      // An alpha name of the account; only a pattern brings its own.
      this._refuse('from');
    }
    if (wire.to.length > SMS_TURBOSMS_MAX_RECIPIENTS) {
      this._refuse('to');
    }
    if (wire.validityMs !== undefined) {
      // `ttl` is Viber's, `hybrid_ttl` of the SMS after a Viber message; an SMS alone has none.
      this._refuse('validity');
    }
    if ((counted?.units ?? 0) > (counted?.encoding === 'ucs-2' ? MAX_UCS2_UNITS : MAX_GSM_UNITS)) {
      this._refuse('text');
    }
    if (
      template !== undefined &&
      !(
        PATTERN_ID.test(template.id) &&
        Object.keys(template.data ?? {}).every((key) => PATTERN_KEY.test(key))
      )
    ) {
      // A registered pattern has an integer id, its variables the keys 1 to 8.
      this._refuse('template');
    }
  }

  /**
   * The body of the send: `sms` with the sender and the text or the pattern, the recipients and
   * the start time.
   * @throws {SmsInvalidError} for a start time more than 14 days ahead.
   */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { from, sendAt, template } = wire;
    const recipients = wire.to.map((to) => this._numberOf(to));
    const start = sendAt === undefined ? {} : { start_time: this._startTimeOf(sendAt) };
    const sender = from === undefined ? {} : { sender: from.value };
    if (template === undefined) {
      return { ...start, recipients, sms: { ...sender, text: wire.text ?? '' } };
    }
    const sms = { ...sender, pattern_id: Number(template.id) };
    const { data = {} } = template;
    if (Object.keys(data).length === 0) {
      return { ...start, recipients, sms };
    }
    // The variables carry the recipients: the same values for each.
    const vars = Object.fromEntries(recipients.map((r) => [r, data]));
    return { ...start, sms: { ...sms, recipients_vars: vars } };
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * A time as `start_time` takes it: ISO 8601 to the minute, rounded up, on Kyiv's clock with its
   * offset (`2026-12-29T10:00:00+02:00`), so it is the same moment whether TurboSMS reads the
   * offset or takes the time as Kyiv's.
   * @throws {SmsInvalidError} for one more than 14 days ahead.
   */
  private _startTimeOf(sendAt: Date): string {
    const time = Math.ceil(sendAt.getTime() / MINUTE_MS) * MINUTE_MS;
    if (time - Date.now() > MAX_SCHEDULE_MS) {
      this._refuse('send-at');
    }
    const wall = this._kyivOf(time);
    const hours = (Date.parse(`${wall.replace(' ', 'T')}Z`) - time) / HOUR_MS;
    return `${wall.replace(' ', 'T')}+${String(hours).padStart(2, '0')}:00`;
  }

  /** A time on Kyiv's clock: `yyyy-MM-dd HH:mm:ss`. */
  private _kyivOf(time: number): string {
    const parts: Partial<Record<string, string>> = {};
    for (const part of KYIV.formatToParts(time)) {
      parts[part.type] = part.value;
    }
    const day = `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}`;
    return `${day} ${parts['hour'] ?? ''}:${parts['minute'] ?? ''}:${parts['second'] ?? ''}`;
  }

  /**
   * The ISO time in UTC of a time of an event (`yyyy-MM-dd HH:mm:ss` on Kyiv's clock); none for
   * another form, and for the hour that comes twice when summer time ends.
   */
  private _isoOf(wall: string | undefined): string | undefined {
    if (wall === undefined || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(wall)) {
      return undefined;
    }
    const local = Date.parse(`${wall.replace(' ', 'T')}Z`);
    const times = Number.isNaN(local)
      ? []
      : KYIV_OFFSETS.map((h) => local - h * HOUR_MS).filter((t) => this._kyivOf(t) === wall);
    const [time] = times;
    return time === undefined || times.length > 1 ? undefined : new Date(time).toISOString();
  }

  /**
   * The result of every recipient, by its number: its `message_id`, or refused with its code.
   * One without an answer, taken without an id or failed with one is `not-answered`.
   * @throws {SmsProviderError} when none was accepted and one is `not-answered` (it may have been
   * sent); the class of the first code when every recipient was refused.
   */
  private _resultsOf(wire: WireSms, answer: unknown): readonly SmsRecipientResult[] {
    const entries = this._entriesOf(answer);
    const results = wire.to.map((to): SmsRecipientResult => {
      const number = this._numberOf(to);
      const own = entries.filter((i) => this._textOf(i.phone)?.replace(/^\+/, '') === number);
      // A number answered twice (407, a duplicate) was taken when one of its answers says so.
      const taken = own.find((i) => RECIPIENT_OK.has(this._codeOf(i) ?? ''));
      const messageId = this._textOf(taken?.message_id);
      if (messageId !== undefined) {
        return { to, isAccepted: true, messageId };
      }
      const code = this._codeOf(own[0]);
      const hasId = own.some((i) => this._textOf(i.message_id) !== undefined);
      if (taken !== undefined || hasId || code === undefined) {
        return { to, isAccepted: false, reason: NOT_ANSWERED };
      }
      return { to, isAccepted: false, reason: code };
    });
    if (results.every((r) => !r.isAccepted)) {
      if (results.some((r) => r.reason === NOT_ANSWERED)) {
        throw this._unknownOf(answer);
      }
      const reason = results[0]?.reason ?? '';
      const cls = CODES[reason] ?? SmsProviderError;
      throw new cls({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason,
        $sensitive: { body: answer },
      });
    }
    return results;
  }

  /** The answers of the recipients in `response_result`. */
  private _entriesOf(answer: unknown): readonly TurbosmsRecipient[] {
    const list =
      typeof answer === 'object' && answer !== null && 'response_result' in answer
        ? answer.response_result
        : undefined;
    return (Array.isArray(list) ? list : []).filter(
      (i): i is TurbosmsRecipient => typeof i === 'object' && i !== null,
    );
  }

  /** The error of an answer that does not say what became of a recipient. */
  private _unknownOf(answer: unknown): SmsProviderError {
    return new SmsProviderError({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      reason: NOT_ANSWERED,
      $sensitive: { body: answer },
    });
  }

  /**
   * The error of a request that was not taken (with a `200`): the class of its code,
   * `SmsProviderError` for an unknown one, or when a recipient got a message id all the same.
   */
  private _failureOf(answer: unknown, op: string): BaseError {
    if (this._entriesOf(answer).some((i) => this._textOf(i.message_id) !== undefined)) {
      return this._unknownOf(answer);
    }
    const code = this._codeOf(answer);
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
      $sensitive: { body: answer },
    });
  }

  /** The `response_code` of an answer or of one recipient, whatever form the body came in. */
  private _codeOf(answer: unknown): string | undefined {
    const value = this._parsedOf(answer);
    return typeof value === 'object' && value !== null && 'response_code' in value
      ? this._textOf(value.response_code)
      : undefined;
  }

  /** The JSON of a text or bytes body (an answer of another content type); else as it is. */
  private _parsedOf(answer: unknown): unknown {
    const text = answer instanceof Uint8Array ? new TextDecoder().decode(answer) : answer;
    if (typeof text !== 'string') {
      return text;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  /** The event of a webhook: a JSON body, else a form body, its `data[x]` fields as `data`. */
  private _eventOf(wire: WireReport): Readonly<Record<string, unknown>> {
    if (wire.body.trimStart().startsWith('{')) {
      return this.reportJsonOf(wire);
    }
    const event: Record<string, unknown> = {};
    const data: Record<string, string> = {};
    for (const [key, value] of Object.entries(this.reportFormOf(wire))) {
      const field = /^data\[(\w+)\]$/.exec(key)?.[1];
      if (field === undefined) {
        event[key] = value;
      } else {
        data[field] = value;
      }
    }
    return { ...event, data };
  }

  /**
   * Checks the `signature` of an event: the SHA1 (hex) of the webhook's secret key followed by the
   * event's `id`, in constant time.
   * @throws {SmsReportSignatureError} for another or none; {DeveloperError}
   * `leyyo.sms.turbosms.no-report-secret` when the options give no key.
   */
  private _checkSignature(event: Readonly<Record<string, unknown>>): void {
    const { reportSecret } = this.resolved();
    if (reportSecret === undefined || reportSecret === '') {
      throw new DeveloperError(
        'leyyo.sms.turbosms.no-report-secret',
        'TurboSMS webhooks need the secret key of the webhook',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'TurboSMS signs every webhook event with the secret security key set on the webhook (SHA1 of the key and the event id); it is needed to check them.',
          fix: 'Set a secret key on the webhook in the TurboSMS account and give the same value as SMS_TURBOSMS_REPORT_SECRET.',
        },
      );
    }
    const id = this._textOf(event['id']);
    const signature = this._textOf(event['signature']);
    if (id === undefined || signature === undefined) {
      throw this.refuseReport('no id or signature');
    }
    const expected = createHash('sha1').update(`${reportSecret}${id}`).digest();
    const given = Buffer.from(signature, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw this.refuseReport('signature does not match');
    }
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }

  /** A number as TurboSMS takes it: international, without `+` (`380…`). */
  private _numberOf(to: string): string {
    return to.replace(/^\+/, '');
  }
}
