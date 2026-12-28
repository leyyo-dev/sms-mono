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
import { SMS_ISMS_BASE_URL, SmsIsmsConfig, type SmsIsmsOptions } from './config/isms.config.ts';

/** The setup of `SmsIsms`: `.configure(...)`, `.attach()`. */
export class SmsIsmsSetup extends SmsSetup<SmsIsms, SmsIsmsOptions> {}

/** The most recipients of one call (`-1010` above it). */
export const SMS_ISMS_MAX_RECIPIENTS = 50;

/** How iSMS counts a text of one `type`: the first part, each next one, and five joined parts. */
interface TextType {
  readonly type: string;
  readonly first: number;
  readonly next: number;
  readonly most: number;
}

/** `type` 1, ASCII. */
const ASCII: TextType = { type: '1', first: 153, next: 146, most: 737 };

/** `type` 2, Unicode. */
const UNICODE: TextType = { type: '2', first: 63, next: 56, most: 287 };

/** A text of ASCII characters only; `type` 1 is documented for no other. */
const ASCII_TEXT = /^[\x20-\x7E\r\n]*$/;

/** The tokens iSMS replaces with the fields of the account's contact list, in every text. */
const TOKEN = /%(?:name|hpno|email|dob|desc)%/i;

/** A sender ID: at most 11 letters and digits, no space. */
const SENDER = /^[a-zA-Z0-9]{1,11}$/;

/** The code of a message that was taken. */
const TAKEN = '2000';

/** The code of an answer to the balance call. */
const BALANCE_OK = '0';

/** What iSMS answers a postpaid account that asks for its balance. */
const POSTPAID = /INVALID ACCOUNT TYPE/i;

/** iSMS's response codes, of a request and of one recipient. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '-1000': SmsProviderError, // an unknown error
  '-1001': SmsAuthenticationError, // the username or the password
  '-1002': SmsAuthenticationError, // the account is suspended or expired
  '-1003': SmsAuthenticationError, // the IP address is not whitelisted
  '-1004': SmsQuotaError, // not enough credits; nothing was sent
  '-1005': SmsRejectedError, // an invalid type
  '-1006': SmsRejectedError, // the text is too long
  '-1007': SmsRejectedError, // an invalid hex body
  '-1008': SmsInvalidNumberError, // an invalid number (or a missing parameter: the driver sends all)
  '-1009': SmsRejectedError, // prohibited content
  '-1010': SmsRejectedError, // more than 50 numbers
  '-1012': SmsRejectedError, // characters the type cannot carry
  '-1013': SmsAuthenticationError, // the terms and conditions are not accepted
  '-1014': SmsRejectedError, // invalid JSON
  '-1015': SmsRejectedError, // not a POST
};

/**
 * The statuses of iSMS's delivery reports. `DELIVERED` is the operator's acknowledgement, not the
 * handset's, says iSMS; so it is `sent`.
 */
const STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  PENDING: 'queued',
  ACCEPTED: 'sent',
  SENT: 'sent',
  DELIVERED: 'sent',
  UNDELIVERED: 'failed',
  FAIL: 'rejected',
};

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/** An answer of the API, or an object in it. */
type Answer = Readonly<Record<string, unknown>>;

/**
 * iSMS (isms.com.my, Malaysia) over its JSON API (`POST /isms_send_json.php`), through `HttpClient`
 * of `@leyyo/http`, without an SDK: the username and the password of the account in the body of
 * every call. `SmsIsms.configure(SMS_ISMS_CONFIG)` reads `SMS_ISMS_*`,
 * `.configure({ username, password })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * SMS only: the WhatsApp fields are never sent. One call goes to at most 50 recipients and answers
 * a code and an id for each. Templates, send times and validities are refused, a reference and tags
 * dropped. Opening makes no call; `ping` reads the balance.
 */
export class SmsIsms extends SmsBase<HttpClient, SmsIsmsOptions> {
  /** The setup of an iSMS connection; `main` without a name. */
  static create(name?: string): SmsIsmsSetup {
    return new SmsIsmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsIsms(n, settings, hooks),
      SmsIsmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsIsmsOptions, SmsIsmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('isms', name, settings, undefined, hooks);
  }

  /**
   * A delivery report: a GET of the callback address with `msisdn`, `trx_id` and `dn_status` in its
   * query, checked by the secret of the address (`reportSecret`, the query parameter `secret`),
   * since iSMS signs no report. The `messageId` is `trx_id`. One report per call.
   * @see https://www.isms.com.my/sms-api-documentation.php
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    // iSMS documents that it appends `?msisdn=...`: a second `?` is read as `&`.
    const [path = '', ...query] = (wire.url ?? '').split('?');
    const url = `${path}?${query.join('&')}`;
    this.checkReportSecret({ ...wire, url }, this.resolved().reportSecret);
    const fields = new URL(url, 'http://report.invalid').searchParams;
    const messageId = this._textOf(fields.get('trx_id'));
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = this._textOf(fields.get('dn_status')) ?? '';
    const status = STATUSES[providerStatus.toUpperCase()] ?? 'unknown';
    const number = (fields.get('msisdn') ?? '').replace(/\D/g, '');
    return [
      {
        messageId,
        ...(number === '' ? {} : { to: `+${number}` }),
        status,
        providerStatus,
        ...(status === 'failed' || status === 'rejected' ? { reason: providerStatus } : {}),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsIsmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.isms.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, password, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || username.trim() === '' || !password || password.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.isms.missing-credentials',
        'An iSMS connection needs the username and the password of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'iSMS takes the username and the password of the isms.com.my account in the body of every call, and only from an IP address whitelisted on the account.',
          fix: 'Give SMS_ISMS_USERNAME and SMS_ISMS_PASSWORD, and have the address the calls come from whitelisted.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'isms',
        baseUrl: baseUrl ?? SMS_ISMS_BASE_URL,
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

  /**
   * Reads the credit balance of the account (`POST /isms_balance_json.php`), which proves the
   * credentials; it sends nothing. A postpaid account has no balance: iSMS answers that its type is
   * wrong, which proves the credentials too.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { username: un, password: pwd } = this.resolved();
    try {
      const call = { signal, retry: false } as const;
      const { body } = await native.post('isms_balance_json.php', { un, pwd }, call);
      const answer = this._jsonOf(body);
      if (this._codeOf(answer) !== BALANCE_OK && !this._isPostpaid(body)) {
        throw this._failureOf(answer, 'ping');
      }
    } catch (e) {
      // iSMS documents no status of its errors: this answer may come with a 4xx too.
      if (!(e instanceof BaseError && this._isPostpaid(e.sensitive['body']))) {
        throw e;
      }
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const textType = this._checked(wire);
    const { body } = await native.post('isms_send_json.php', this._bodyOf(wire, textType), {
      signal,
      retry: false,
    });
    const answer = this._jsonOf(body);
    const segments = this._segmentsOf(wire, textType);
    return { results: this._resultsOf(wire, answer, segments) };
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
    const answer = this._jsonOf(e.sensitive['body']);
    if (this._entriesOf(answer).some((i) => this._codeOf(i) === TAKEN)) {
      // An error that names a message it took: some may have gone.
      return SmsProviderError;
    }
    const byCode = CODES[this._codeOf(answer) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** iSMS's code of an error (`-1004`), when it is a known one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code =
      e instanceof BaseError ? this._codeOf(this._jsonOf(e.sensitive['body'])) : undefined;
    return code === undefined || CODES[code] === undefined ? undefined : code;
  }

  /**
   * How iSMS carries the text, once the message is one it can take.
   * @throws {SmsInvalidError} with the `field`, before the call.
   */
  private _checked(wire: WireSms): TextType {
    const { from, text = '', counted } = wire;
    if (wire.template !== undefined) {
      // The API has no templates.
      this._refuse('template');
    }
    if (from !== undefined && !SENDER.test(from.value)) {
      this._refuse('from');
    }
    if (wire.to.length > SMS_ISMS_MAX_RECIPIENTS) {
      this._refuse('to');
    }
    if (wire.sendAt !== undefined) {
      // `sendlater` has no documented format or time zone.
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      this._refuse('validity');
    }
    const textType = counted?.encoding === 'gsm-7' && ASCII_TEXT.test(text) ? ASCII : UNICODE;
    if (this._unitsOf(wire, textType) > textType.most || TOKEN.test(text)) {
      this._refuse('text');
    }
    return textType;
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /** The length of a text: septets for `type` 1, UTF-16 code units for `type` 2. */
  private _unitsOf(wire: WireSms, textType: TextType): number {
    return textType === ASCII ? (wire.counted?.units ?? 0) : (wire.text ?? '').length;
  }

  /** The parts of a text as iSMS counts them: 153 and 146 more each, or 63 and 56. */
  private _segmentsOf(wire: WireSms, textType: TextType): number {
    const over = this._unitsOf(wire, textType) - textType.first;
    return over <= 0 ? 1 : 1 + Math.ceil(over / textType.next);
  }

  /** The body of `isms_send_json.php`: one entry per recipient. */
  private _bodyOf(wire: WireSms, { type }: TextType): Answer {
    const { username, password, agreedTerm } = this.resolved();
    return {
      un: username,
      pwd: password,
      type,
      ...(agreedTerm === true ? { agreedterm: 'YES' } : {}),
      ...(wire.from === undefined ? {} : { sendid: wire.from.value }),
      messages: wire.to.map((to) => ({ dstno: this._numberOf(to), msg: wire.text ?? '' })),
    };
  }

  /**
   * The result of every recipient, by its number: its `sms_id`, or refused with its code. One the
   * answer leaves out, or gives a code that does not say it was refused, is `not-answered`.
   * @throws {SmsProviderError} when none was accepted and one is `not-answered` (it may have been
   * sent); the class of the code when the request or every recipient was refused.
   */
  private _resultsOf(
    wire: WireSms,
    answer: Answer | undefined,
    segments: number,
  ): readonly SmsRecipientResult[] {
    const entries = this._entriesOf(answer);
    if (entries.length === 0) {
      throw this._failureOf(answer, 'send');
    }
    const results = wire.to.map((to): SmsRecipientResult => {
      const own = entries.filter((i) => this._textOf(i['dstno']) === this._numberOf(to));
      const taken = own.find((i) => this._codeOf(i) === TAKEN);
      const messageId = this._textOf(taken?.['sms_id']);
      if (messageId !== undefined) {
        return { to, isAccepted: true, messageId, segments };
      }
      const code = this._codeOf(own[0]) ?? '';
      const isRefused =
        taken === undefined && (CODES[code] ?? SmsProviderError) !== SmsProviderError;
      return { to, isAccepted: false, reason: isRefused ? code : NOT_ANSWERED };
    });
    if (results.every((r) => !r.isAccepted)) {
      const reasons = results.map((r) => r.reason ?? NOT_ANSWERED);
      const reason = reasons.find((r) => r === NOT_ANSWERED) ?? reasons[0] ?? NOT_ANSWERED;
      const classes = new Set(reasons.map((r) => CODES[r]));
      const cls = classes.size === 1 ? CODES[reason] : SmsRejectedError;
      throw this._errorOf(
        reason === NOT_ANSWERED ? SmsProviderError : (cls ?? SmsProviderError),
        'send',
        reason,
        answer,
      );
    }
    return results;
  }

  /** The entries of `results`, one per number. */
  private _entriesOf(answer: Answer | undefined): readonly Answer[] {
    const list = answer?.['results'];
    const items: readonly unknown[] = Array.isArray(list) ? list : [];
    return items
      .map((item) => this._jsonOf(item))
      .filter((item): item is Answer => item !== undefined);
  }

  /** Whether the balance call answered that a postpaid account has no balance. */
  private _isPostpaid(body: unknown): boolean {
    return POSTPAID.test(this._textOf(this._jsonOf(body)?.['message'] ?? body) ?? '');
  }

  /** The error of a request that was not taken, also in a `200`: the class of its code. */
  private _failureOf(answer: Answer | undefined, op: string): BaseError {
    const code = this._codeOf(answer);
    const reason = code === undefined || code === TAKEN ? NOT_ANSWERED : code;
    return this._errorOf(CODES[reason] ?? SmsProviderError, op, reason, answer);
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

  /** The `code` of an answer or of one recipient: a number only, never another text. */
  private _codeOf(answer: Answer | undefined): string | undefined {
    const code = this._textOf(answer?.['code']);
    return code !== undefined && /^-?\d+$/.test(code) ? code : undefined;
  }

  /** A number as iSMS takes it: international, without `+`. */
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
