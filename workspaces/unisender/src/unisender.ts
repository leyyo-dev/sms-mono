import { createHash, timingSafeEqual } from 'node:crypto';
import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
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
  SMS_UNISENDER_BASE_URL,
  SmsUnisenderConfig,
  type SmsUnisenderOptions,
} from './config/unisender.config.ts';
import {
  CODE,
  CODES,
  MAX_TEXT_LENGTH,
  RECIPIENT_CODES,
  SENDER,
  SMS_EVENT,
  SMS_UNISENDER_MAX_RECIPIENTS,
  UNISENDER_STATUSES,
} from './constants.ts';

/** The setup of `SmsUnisender`: `.configure(...)`, `.attach()`. */
export class SmsUnisenderSetup extends SmsSetup<SmsUnisender, SmsUnisenderOptions> {}

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/** An object of an answer or a notification, its fields unread. */
type Fields = Readonly<Record<string, unknown>>;

/**
 * Unisender (Russia, Belarus) over its HTTP API (`POST /en/api/sendSms`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: one form to at most 150 recipients, the API key of the account in
 * the body. `SmsUnisender.configure(SMS_UNISENDER_CONFIG)` reads `SMS_UNISENDER_*`,
 * `.configure({ apiKey, from })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * `sendSms` is the only method it calls: no campaigns, no contact lists, no e-mail. Templates, a
 * send time and a validity are refused, a reference and tags dropped. Neither opening nor `ping`
 * makes a call. `report` reads the signed webhook notifications of the SMS statuses.
 */
export class SmsUnisender extends SmsBase<HttpClient, SmsUnisenderOptions> {
  /** The signs Unisender lists for an alpha name. */
  override readonly senderChars: readonly string[] = ['-', '_', '.'];

  /** The setup of a Unisender connection; `main` without a name. */
  static create(name?: string): SmsUnisenderSetup {
    return new SmsUnisenderSetup(
      name,
      (settings, n, _library, hooks) => new SmsUnisender(n, settings, hooks),
      SmsUnisenderConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsUnisenderOptions, SmsUnisenderOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('unisender', name, settings, undefined, hooks);
  }

  /**
   * A webhook notification (`json_post`), checked by its `auth`: the MD5 of the body with the API
   * key in the place of `auth`. It holds one event, or a list per user (`events_by_user`); every
   * `sms_status` with an `sms_id` answers a report, other events and the SMS of campaigns none.
   * @see https://www.unisender.com/ru/support/api/common/sistema-uvedomlenij-o-sobytiyah-webhooks/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    const notification = this.reportJsonOf(wire);
    this._checkAuth(wire, notification['auth']);
    return this._eventsOf(notification).flatMap(({ event, data }): SmsReport[] => {
      const messageId = this._textOf(data['sms_id']);
      if (event['event_name'] !== SMS_EVENT || messageId === undefined) {
        return [];
      }
      const phone = this._numberOf(this._textOf(data['phone']) ?? '');
      const providerStatus = this._textOf(data['status']) ?? '';
      const at = this._isoOf(event['event_time']);
      return [
        {
          messageId,
          ...(/^\d+$/.test(phone) ? { to: `+${phone}` } : {}),
          status: this._statusOf(providerStatus),
          providerStatus,
          ...(providerStatus.startsWith('err_') ? { reason: providerStatus } : {}),
          ...(at === undefined ? {} : { at }),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsUnisenderOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.unisender.missing-api-key`.
   */
  protected open(): Promise<HttpClient> {
    const { baseUrl, callTimeoutMs } = this.resolved();
    this._keyOf();
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'unisender',
        baseUrl: baseUrl ?? SMS_UNISENDER_BASE_URL,
        // A third party: no correlation id, no baggage.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const form = this._formOf(wire);
    let answer: unknown;
    try {
      // The texts of the errors come in the language of the path; only the codes are read.
      const { body } = await native.post('en/api/sendSms', form.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal,
        retry: false,
      });
      answer = this._parsedOf(body);
    } catch (e) {
      const body = e instanceof BaseError ? e.sensitive['body'] : undefined;
      if (this._isAboutOne(this._codeOf(body), wire)) {
        throw this._failureOf(this._parsedOf(body), wire);
      }
      throw e;
    }
    const { result, error } = this._fieldsOf(answer);
    if (error !== undefined || this._codeOf(answer) !== undefined) {
      throw this._failureOf(answer, wire);
    }
    return { results: this._resultsOf(wire, result, answer) };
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
    const byCode = CODES[this._codeOf(e.sensitive['body']) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** Unisender's error code (`invalid_api_key`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /**
   * The API key of the account.
   * @throws {DeveloperError} `leyyo.sms.unisender.missing-api-key`.
   */
  private _keyOf(): string {
    const { apiKey } = this.resolved();
    if (!apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.unisender.missing-api-key',
        'A Unisender connection needs the API key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Unisender takes the API key of the account in the body of every call and signs its webhook notifications with it; it is shown under "Интеграция и API" of the settings, once the access to the API is on.',
          fix: 'Give SMS_UNISENDER_API_KEY, the API key of the Unisender account.',
        },
      );
    }
    return apiKey.trim();
  }

  /**
   * The form of a send. The key goes in the body only, and nothing in the query: Unisender advises
   * it, and fails a call that mixes both.
   * @throws {SmsInvalidError} with the `field`, for what `sendSms` cannot take.
   */
  private _formOf(wire: WireSms): URLSearchParams {
    const { from, text = '' } = wire;
    if (wire.template !== undefined) {
      return this._refuse('template');
    }
    if (from?.kind !== 'alphanumeric' || !SENDER.test(from.value)) {
      // A registered alpha name, required on every message.
      return this._refuse('from');
    }
    if (text.length > MAX_TEXT_LENGTH) {
      this._refuse('text');
    }
    if (wire.to.length > SMS_UNISENDER_MAX_RECIPIENTS) {
      this._refuse('to');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    return new URLSearchParams({
      format: 'json',
      api_key: this._keyOf(),
      phone: wire.to.map((to) => this._numberOf(to)).join(','),
      sender: from.value,
      text,
    });
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * The result of every recipient, by its number: its `sms_id`, or refused with its code. One
   * without an answer, or whose answer does not say that nothing went, is `not-answered`.
   * @throws {SmsProviderError} when none was accepted and one is `not-answered` (it may have been
   * sent); the class of the first code when every recipient was refused.
   */
  private _resultsOf(
    wire: WireSms,
    result: unknown,
    answer: unknown,
  ): readonly SmsRecipientResult[] {
    // An object for one number, a list for several.
    const entries = (Array.isArray(result) ? result : [result]).map((i) => this._fieldsOf(i));
    const results = wire.to.map((to): SmsRecipientResult => {
      const own = entries.filter(
        (i) => this._numberOf(this._textOf(i['phone']) ?? '') === this._numberOf(to),
      );
      const taken = own.find((i) => !this._isFailure(i) && this._textOf(i['sms_id']) !== undefined);
      const messageId = this._textOf(taken?.['sms_id']);
      if (messageId !== undefined) {
        return { to, isAccepted: true, messageId };
      }
      const code = this._codeOf(own[0]);
      const hasId = own.some((i) => this._textOf(i['sms_id']) !== undefined);
      const isRefused = code !== undefined && !hasId && this._isRefusal(CODES[code]);
      return { to, isAccepted: false, reason: isRefused ? code : NOT_ANSWERED };
    });
    if (results.every((r) => !r.isAccepted)) {
      const isUnknown = results.some((r) => r.reason === NOT_ANSWERED);
      const reason = isUnknown ? NOT_ANSWERED : (results[0]?.reason ?? NOT_ANSWERED);
      throw this._errorOf(CODES[reason] ?? SmsProviderError, reason, answer);
    }
    return results;
  }

  /** Whether an entry of a recipient carries an error. */
  private _isFailure(entry: Fields): boolean {
    return entry['error'] !== undefined || entry['code'] !== undefined;
  }

  /** Whether a class says that the message of a recipient did not go. */
  private _isRefusal(cls: SmsErrorClass | undefined): boolean {
    return cls === SmsInvalidNumberError || cls === SmsRejectedError;
  }

  /** Whether a code of a whole call is about one of its several recipients. */
  private _isAboutOne(code: string | undefined, wire: WireSms): boolean {
    return code !== undefined && RECIPIENT_CODES.has(code) && wire.to.length > 1;
  }

  /**
   * The error of a call that failed: the class of its code, `SmsProviderError` for an unknown one
   * and for a code about one of several recipients, as the others may have been sent.
   */
  private _failureOf(answer: unknown, wire: WireSms): BaseError {
    const code = this._codeOf(answer);
    const cls = this._isAboutOne(code, wire) ? undefined : CODES[code ?? ''];
    return this._errorOf(cls ?? SmsProviderError, code, answer);
  }

  /** An error of a send; the answer, whose text may hold a number, only in its sensitive params. */
  private _errorOf(cls: SmsErrorClass, reason: string | undefined, answer: unknown): BaseError {
    return new cls({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      ...(reason === undefined ? {} : { reason }),
      $sensitive: { body: answer },
    });
  }

  /** The `code` of an answer that has the form of a code, whatever form its body came in. */
  private _codeOf(answer: unknown): string | undefined {
    const { code } = this._fieldsOf(this._parsedOf(answer));
    return typeof code === 'string' && CODE.test(code) ? code : undefined;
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

  /** An object's fields; none for anything else. */
  private _fieldsOf(value: unknown): Fields {
    return typeof value === 'object' && value !== null ? (value as Fields) : {};
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }

  /** A number as the driver gives it to Unisender: international, without `+` (`79…`). */
  private _numberOf(to: string): string {
    return to.replace(/^\+/, '');
  }

  /**
   * Checks the `auth` of a notification in constant time: the MD5 (hex) of the body exactly as it
   * came, with the API key in the place of the value of `auth`.
   * @throws {SmsReportSignatureError} for another or none.
   */
  private _checkAuth(wire: WireReport, auth: unknown): void {
    const key = Buffer.from(this._keyOf(), 'utf8');
    // One character per byte, so the bytes hashed are the bytes that came.
    const raw = Buffer.from(wire.bytes).toString('latin1');
    const found = /"auth"\s*:\s*"([0-9a-f]{32})"/.exec(raw);
    const given = found?.[1];
    if (found === null || given === undefined || given !== auth) {
      throw this.refuseReport('no auth');
    }
    const end = found.index + found[0].length - 1;
    const expected = createHash('md5')
      .update(raw.slice(0, end - given.length), 'latin1')
      .update(key)
      .update(raw.slice(end), 'latin1')
      .digest();
    if (!timingSafeEqual(Buffer.from(given, 'hex'), expected)) {
      throw this.refuseReport('auth does not match');
    }
  }

  /**
   * The events of a notification with their data: those of every user, or the notification itself
   * when it holds one event (`single_event`), its data at the top.
   */
  private _eventsOf(notification: Fields): readonly { event: Fields; data: Fields }[] {
    const users = notification['events_by_user'];
    if (!Array.isArray(users)) {
      return [{ event: notification, data: notification }];
    }
    return users.flatMap((user) => {
      const { events } = this._fieldsOf(user);
      return (Array.isArray(events) ? events : []).map((i) => {
        const event = this._fieldsOf(i);
        return { event, data: this._fieldsOf(event['event_data']) };
      });
    });
  }

  /**
   * The status of an SMS; a new one by its start, as Unisender promises: `err_` failed, `ok_` is
   * on its way or delivered.
   */
  private _statusOf(status: string): SmsReportStatus {
    return (
      UNISENDER_STATUSES[status] ??
      (status.startsWith('err_') ? 'failed' : status.startsWith('ok_') ? 'sent' : 'unknown')
    );
  }

  /** The ISO time of an `event_time` (`YYYY-MM-DD hh:mm:ss` in UTC); none for another form. */
  private _isoOf(value: unknown): string | undefined {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) {
      return undefined;
    }
    const time = Date.parse(`${value.replace(' ', 'T')}Z`);
    return Number.isNaN(time) ? undefined : new Date(time).toISOString();
  }
}
