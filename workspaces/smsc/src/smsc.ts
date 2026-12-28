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
import { SMS_SMSC_BASE_URL, SmsSmscConfig, type SmsSmscOptions } from './config/smsc.config.ts';
import {
  CHANNEL_PREFIX,
  COMMENT_MARK,
  MAX_VALIDITY_MS,
  MINUTE_MS,
  NO_STATUS,
  NUMBER_CODES,
  NUMBER_NO_ERROR,
  NUMBER_STATUSES,
  NUMBER_TAKEN,
  REQUEST_CODES,
  SMS_SMSC_MAX_TEXT,
  SMS_TYPES,
  SMSC_STATUSES,
} from './constants.ts';

/** The setup of `SmsSmsc`: `.configure(...)`, `.attach()`. */
export class SmsSmscSetup extends SmsSetup<SmsSmsc, SmsSmscOptions> {}

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/** The statuses of a report that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/** The fields of an answer, of a number in it, or of a report. */
type SmscFields = Readonly<Record<string, unknown>>;

/** What became of one number, with the error class of a refused one. */
interface SmscOutcome {
  readonly result: SmsRecipientResult;
  readonly cls?: SmsErrorClass | undefined;
}

/**
 * SMSC (Ukraine) over its HTTP API (`POST /sys/send.php`, a form with JSON answers), through
 * `HttpClient` of `@leyyo/http`, without an SDK: one request to every recipient, the API key or
 * the login and password of the account in the form body. `SmsSmsc.configure(SMS_SMSC_CONFIG)`
 * reads `SMS_SMSC_*`, `.configure({ apiKey })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * SMS only: a text that SMSC would turn into a call or a messenger message is refused. SMSC
 * answers one id for the whole request and says per number what it refused. Templates are refused,
 * a reference and tags dropped. Opening makes no call; `ping` reads the balance.
 */
export class SmsSmsc extends SmsBase<HttpClient, SmsSmscOptions> {
  /** The setup of an SMSC connection; `main` without a name. */
  static create(name?: string): SmsSmscSetup {
    return new SmsSmscSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsc(n, settings, hooks),
      SmsSmscConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmscOptions, SmsSmscOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsc', name, settings, undefined, hooks);
  }

  /**
   * A delivery status SMSC posts to the handler address of the account (a form body, or JSON with
   * `fmt=3` in the address), checked by its `sha1`: the hash of `id:phone:status:<secret>` with
   * the secret string of that address (`reportSecret`). The `messageId` is `id`, the one of the
   * whole request, so a report is told apart by its `to`. An incoming message, a call and a status
   * of another channel answer no report.
   * @see https://smsc.ua/api/http/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    const secret = this._reportSecretOf();
    const fields: SmscFields = wire.body.trimStart().startsWith('{')
      ? this.reportJsonOf(wire)
      : this.reportFormOf(wire);
    if (fields['mes'] !== undefined || fields['waitcall'] !== undefined) {
      // Hashed over other fields; nothing of them is read.
      return [];
    }
    const messageId = this._textOf(fields['id']);
    const phone = this._textOf(fields['phone']);
    const providerStatus = this._textOf(fields['status']);
    if (messageId === '' || phone === '' || providerStatus === '') {
      throw this.refuseReport('no id, phone or status');
    }
    this._checkHash(`${messageId}:${phone}:${providerStatus}:${secret}`, fields['sha1']);
    const type = this._textOf(fields['type']);
    return type === '' || SMS_TYPES.has(type)
      ? [this._reportOf(messageId, phone, providerStatus, fields)]
      : [];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmscOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsc.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { baseUrl, callTimeoutMs } = this.resolved();
    if (Object.values(this._credentials()).some((i) => i.trim() === '')) {
      throw new DeveloperError(
        'leyyo.sms.smsc.missing-credentials',
        'An SMSC connection needs an API key, or the login and the password of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMSC takes an API key, or the login and the password, with every call; both are set in the account.',
          fix: 'Give SMS_SMSC_API_KEY, or SMS_SMSC_LOGIN and SMS_SMSC_PASSWORD.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsc',
        baseUrl: baseUrl ?? SMS_SMSC_BASE_URL,
        // A third party: no correlation id, no baggage; the credentials go in the form body.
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
   * Reads the balance of the account (`/sys/balance.php`), which proves the credentials; it sends
   * nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const answer = await this._post(native, 'sys/balance.php', {}, signal);
    if (this._codeOf(answer) !== undefined || this._textOf(answer?.['balance']) === '') {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const answer = await this._post(native, 'sys/send.php', this._fieldsOf(wire), signal);
    const batchId = this._textOf(answer?.['id']);
    if (this._codeOf(answer) !== undefined || batchId === '') {
      throw this._failureOf(answer, 'send');
    }
    return { batchId, results: this._resultsOf(wire, answer) };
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
    const byCode = REQUEST_CODES[this._codeOf(this._parsedOf(e.sensitive['body'])) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** SMSC's `error_code` (`7`), when it is a known one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code =
      e instanceof BaseError ? this._codeOf(this._parsedOf(e.sensitive['body'])) : undefined;
    return code === undefined || REQUEST_CODES[code] === undefined ? undefined : code;
  }

  /** The credentials of a call: the API key alone, else the login and the password. */
  private _credentials(): Readonly<Record<string, string>> {
    const { apiKey, login, password } = this.resolved();
    return apiKey !== undefined && apiKey.trim() !== ''
      ? { apikey: apiKey }
      : { login: login ?? '', psw: password ?? '' };
  }

  /** Posts a form with the credentials and answers the JSON of the body, if it is an object. */
  private async _post(
    native: HttpClient,
    path: string,
    fields: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<SmscFields | undefined> {
    const form = new URLSearchParams({ ...this._credentials(), ...fields, fmt: '3' });
    const { body } = await native.post(path, form.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: '*/*' },
      signal,
      retry: false,
    });
    return this._parsedOf(body);
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    const { text = '', validityMs } = wire;
    if (wire.template !== undefined) {
      // SMSC's templates are texts of the account; a send takes no id of one.
      refuse('template');
    }
    if (text.length > SMS_SMSC_MAX_TEXT || CHANNEL_PREFIX.test(text) || COMMENT_MARK.test(text)) {
      // Too long, no SMS at all, or an SMS cut at the comment.
      refuse('text');
    }
    if (validityMs !== undefined && (validityMs < MINUTE_MS || validityMs > MAX_VALIDITY_MS)) {
      refuse('validity');
    }
  }

  /** The fields of the send. */
  private _fieldsOf(wire: WireSms): Record<string, string> {
    const { from, sendAt, validityMs } = wire;
    return {
      // With `+`: without it SMSC may "correct" a number into another one.
      phones: wire.to.join(','),
      mes: wire.text ?? '',
      // Its default is windows-1251.
      charset: 'utf-8',
      // The outcome of every number in the answer.
      op: '1',
      ...(from === undefined ? {} : { sender: from.value.replace(/^\+/, '') }),
      // `0` and a Unix time in seconds: the form without a time zone. Never earlier than asked.
      ...(sendAt === undefined ? {} : { time: `0${String(Math.ceil(sendAt.getTime() / 1000))}` }),
      ...(validityMs === undefined ? {} : { valid: this._validOf(validityMs) }),
    };
  }

  /** A validity as `valid` takes it: `hh:mm`, `00:01` to `24:00`, rounded up to the minute. */
  private _validOf(validityMs: number): string {
    const minutes = Math.ceil(validityMs / MINUTE_MS);
    const pad = (value: number): string => String(value).padStart(2, '0');
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }

  /**
   * The result of every recipient, by its number in `phones`.
   * @throws {SmsProviderError} when none was accepted and the answer does not say what became of
   * one (it may have been sent); the class of the first number when every one was refused.
   */
  private _resultsOf(wire: WireSms, answer: SmscFields | undefined): readonly SmsRecipientResult[] {
    const list = answer?.['phones'];
    const entries = (Array.isArray(list) ? list : []).filter(
      (i): i is SmscFields => typeof i === 'object' && i !== null,
    );
    // `cnt` is the parts of the message, or those of all numbers; for one number both are the same.
    const parts = wire.to.length === 1 ? Number(answer?.['cnt']) : 0;
    const outcomes = wire.to.map((to): SmscOutcome => {
      const digits = this._digitsOf(to);
      const own = entries.filter((i) => this._digitsOf(this._textOf(i['phone'])) === digits);
      const outcome = this._numberOutcomeOf(to, own);
      return outcome.result.isAccepted && Number.isInteger(parts) && parts > 0
        ? { result: { ...outcome.result, segments: parts } }
        : outcome;
    });
    const results = outcomes.map((o) => o.result);
    if (results.some((r) => r.isAccepted)) {
      return results;
    }
    const isKnown = outcomes.every((o) => o.cls !== undefined);
    const cls = (isKnown ? outcomes[0]?.cls : undefined) ?? SmsProviderError;
    throw new cls({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      reason: isKnown ? results[0]?.reason : NOT_ANSWERED,
      $sensitive: { body: answer },
    });
  }

  /**
   * What became of one number from its entries: refused with a known error or status, accepted
   * without one; `not-answered` without an entry or for a code that does not say.
   */
  private _numberOutcomeOf(to: string, entries: readonly SmscFields[]): SmscOutcome {
    const found = entries.map((i): SmscOutcome => {
      const code = this._textOf(i['error']);
      const status = this._textOf(i['status']);
      const cls = NUMBER_CODES[code] ?? NUMBER_STATUSES[status];
      if (cls !== undefined) {
        const reason = NUMBER_CODES[code] === undefined ? `status-${status}` : `err-${code}`;
        return { result: { to, isAccepted: false, reason }, cls };
      }
      const isAccepted = NUMBER_NO_ERROR.has(code) && NUMBER_TAKEN.has(status);
      return { result: { to, isAccepted, ...(isAccepted ? {} : { reason: NOT_ANSWERED }) } };
    });
    return (
      // A number answered twice was taken when one of its answers says so.
      found.find((o) => o.result.isAccepted) ??
      found.find((o) => o.cls === undefined) ??
      found[0] ?? { result: { to, isAccepted: false, reason: NOT_ANSWERED } }
    );
  }

  /** The error of a request that was not taken (with a `200`): the class of its `error_code`. */
  private _failureOf(answer: SmscFields | undefined, op: string): BaseError {
    const code = this._codeOf(answer);
    const cls = REQUEST_CODES[code ?? ''] ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
      $sensitive: { body: answer },
    });
  }

  /** The `error_code` of an answer; `undefined` when it has none. */
  private _codeOf(answer: SmscFields | undefined): string | undefined {
    const code = this._textOf(answer?.['error_code']);
    if (code !== '') {
      return code;
    }
    // An error without its code is an error all the same.
    return this._textOf(answer?.['error']) === '' ? undefined : 'unknown';
  }

  /** The JSON object of a body, whatever form it came in; `undefined` for anything else. */
  private _parsedOf(body: unknown): SmscFields | undefined {
    let value = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null ? (value as SmscFields) : undefined;
  }

  /** The report of a checked status: its error code and the time of the change. */
  private _reportOf(
    messageId: string,
    phone: string,
    providerStatus: string,
    fields: SmscFields,
  ): SmsReport {
    const code = this._textOf(fields['err']);
    const status = code === NO_STATUS ? 'unknown' : (SMSC_STATUSES[providerStatus] ?? 'unknown');
    const reason = NUMBER_NO_ERROR.has(code) ? `status-${providerStatus}` : `err-${code}`;
    const at = this._isoOf(this._textOf(fields['ts']));
    return {
      messageId,
      to: `+${this._digitsOf(phone)}`,
      status,
      providerStatus,
      ...(ON_THE_WAY.includes(status) ? {} : { reason }),
      ...(at === undefined ? {} : { at }),
    };
  }

  /**
   * The secret string of the handler address.
   * @throws {DeveloperError} `leyyo.sms.smsc.no-report-secret` when the options give none.
   */
  private _reportSecretOf(): string {
    const { reportSecret } = this.resolved();
    if (reportSecret === undefined || reportSecret === '') {
      throw new DeveloperError(
        'leyyo.sms.smsc.no-report-secret',
        'SMSC delivery statuses need the secret string of the handler address',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMSC signs a delivery status only when the handler address of the account carries a secret string (?sha1=<secret>); it is needed to check them.',
          fix: 'Add ?sha1=<secret> to the handler address in the settings of the SMSC account and give the same secret as SMS_SMSC_REPORT_SECRET.',
        },
      );
    }
    return reportSecret;
  }

  /**
   * Checks the `sha1` of a status (hex) in constant time.
   * @throws {SmsReportSignatureError} for another or none.
   */
  private _checkHash(signed: string, sha1: unknown): void {
    const expected = createHash('sha1').update(signed).digest();
    const given = Buffer.from(this._textOf(sha1), 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw this.refuseReport('sha1 does not match');
    }
  }

  /** The ISO time of a Unix time in seconds; none for anything else. */
  private _isoOf(seconds: string): string | undefined {
    return /^[1-9]\d{0,10}$/.test(seconds)
      ? new Date(Number(seconds) * 1000).toISOString()
      : undefined;
  }

  /** A number or a text, as text; empty for anything else. */
  private _textOf(value: unknown): string {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' ? text.trim() : '';
  }

  /** The digits of a phone number. */
  private _digitsOf(phone: string): string {
    return phone.replace(/\D/g, '');
  }
}
