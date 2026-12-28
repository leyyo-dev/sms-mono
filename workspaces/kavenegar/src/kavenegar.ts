import { BaseError, DeveloperError, networkErrors, type HookSet } from '@leyyo/core';
import { inspect } from 'node:util';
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
  type SmsTemplate,
  type SmsTransport,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_KAVENEGAR_BASE_URL,
  SmsKavenegarConfig,
  type SmsKavenegarOptions,
} from './config/kavenegar.config.ts';

/** The setup of `SmsKavenegar`: `.configure(...)`, `.attach()`. */
export class SmsKavenegarSetup extends SmsSetup<SmsKavenegar, SmsKavenegarOptions> {}

/** The most recipients of one call (`receptor`; error 414 above it). */
export const SMS_KAVENEGAR_MAX_RECIPIENTS = 200;

/** The longest text of an SMS line, in characters (error 413 above it). */
export const SMS_KAVENEGAR_MAX_TEXT = 1800;

/** The longest value of a template. */
const MAX_TOKEN = 100;

/** The values a template takes, and how many spaces each may hold. */
const TOKENS: ReadonlyMap<string, number> = new Map([
  ['token', 0],
  ['token2', 0],
  ['token3', 0],
  ['token10', 5],
  ['token20', 8],
]);

/** The code of a call that succeeded. */
const OK = '200';

/** The classes of Kavenegar's codes (`return.status`, also the status of the answer). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '400': SmsRejectedError, // incomplete parameters
  '401': SmsAuthenticationError, // the account is disabled
  '402': SmsProviderError, // the operation failed
  '403': SmsAuthenticationError, // the API key is not valid
  '404': SmsRejectedError, // unknown method
  '405': SmsProviderError, // the wrong one of GET and POST
  '406': SmsRejectedError, // a required parameter is empty
  '407': SmsAuthenticationError, // no access to the information asked for
  '409': SmsUnavailableError, // the server cannot answer, try later
  '411': SmsInvalidNumberError, // the recipient is not valid
  '412': SmsRejectedError, // the sender is not valid
  '413': SmsRejectedError, // the text is empty or too long
  '414': SmsRejectedError, // too many recipients
  '415': SmsRejectedError, // the start index is past the end
  '416': SmsAuthenticationError, // the source IP is not the one of the settings
  '417': SmsRejectedError, // the send time is wrong or past
  '418': SmsQuotaError, // not enough credit
  '419': SmsRejectedError, // the arrays differ in length
  '420': SmsRejectedError, // a link in the text is restricted for the account
  '422': SmsRejectedError, // a character that cannot be processed
  '424': SmsRejectedError, // the template is not found or not approved
  '426': SmsAuthenticationError, // needs the advanced service
  '427': SmsAuthenticationError, // the line needs another access level
  '428': SmsRejectedError, // the code cannot go by a voice call
  '429': SmsQuotaError, // the IP is limited
  '431': SmsRejectedError, // a value of the template has a wrong form
  '432': SmsRejectedError, // the template has no `%token`
  '451': SmsQuotaError, // too many calls
  '501': SmsAuthenticationError, // a test account sends only to its owner
  '607': SmsRejectedError, // unknown tag
};

/** The statuses of a message Kavenegar took: queued, scheduled, sent to the operator, delivered. */
const TAKEN: ReadonlySet<string> = new Set(['1', '2', '4', '5', '10']);

/** The statuses of a message that does not go: failed, undelivered, cancelled, blocked. */
const REFUSED: ReadonlySet<string> = new Set(['6', '11', '13', '14']);

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/** One call of the API. */
interface KavenegarCall {
  /** The method, below `/v1/<key>/`. */
  readonly method: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  readonly op: string;
}

/** One message of an answer (`entries`). */
interface KavenegarEntry {
  readonly messageid?: unknown;
  readonly receptor?: unknown;
  readonly status?: unknown;
}

/**
 * Kavenegar (Iran) over its REST API (`/v1/<key>/sms/send.json`, a form), through `HttpClient` of
 * `@leyyo/http`, without an SDK. `SmsKavenegar.configure(SMS_KAVENEGAR_CONFIG)` reads
 * `SMS_KAVENEGAR_*`, `.configure({ apiKey })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Kavenegar takes the API key only in the path of the address, and an error of the HTTP client
 * holds that address. So no error of the client leaves the driver: `mapError` answers a new error
 * with Kavenegar's code and, for a network failure, only the error of the system as its cause.
 *
 * A text goes as one call to at most 200 recipients, answered per recipient; a template goes
 * through `verify/lookup`, one recipient per call. Validities are refused, references and tags
 * dropped. Opening makes no call; `ping` reads the account. The fields of the status callback are
 * not documented, so there are no delivery reports.
 */
export class SmsKavenegar extends SmsBase<HttpClient, SmsKavenegarOptions> {
  /** The setup of a Kavenegar connection; `main` without a name. */
  static create(name?: string): SmsKavenegarSetup {
    return new SmsKavenegarSetup(
      name,
      (settings, n, _library, hooks) => new SmsKavenegar(n, settings, hooks),
      SmsKavenegarConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsKavenegarOptions, SmsKavenegarOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('kavenegar', name, settings, undefined, hooks);
  }

  /**
   * The SMS error of an error of the HTTP client, without that error: its params, its message and
   * its stack hold the address, and so the API key. The new error has the code as its `reason`,
   * the HTTP status and the network code in `sensitive`, and only the error of the system (which
   * knows a host, never a path) as its cause.
   */
  override mapError(e: unknown, op = 'native'): BaseError {
    const mapped = super.mapError(e, op);
    if (mapped === e) {
      // An SMS error or a developer error; `errorClassOf` gives every other error a class.
      return mapped;
    }
    const system = this._systemErrorOf(e);
    const params = {
      ...mapped.params,
      $sensitive: {
        ...(e instanceof BaseError && typeof e.params['status'] === 'number'
          ? { status: e.params['status'] }
          : {}),
        ...(system === undefined ? {} : { code: networkErrors.codeOf(system) }),
      },
    };
    const cls = this.errorClassOf(e);
    return system === undefined || this._holdsKey(system)
      ? new cls(params)
      : cls.from(system, params);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsKavenegarOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.kavenegar.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.kavenegar.missing-credentials',
        'A Kavenegar connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Kavenegar takes the API key of the account in the path of every call; it is shown in the account settings of the panel.',
          fix: 'Give SMS_KAVENEGAR_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'kavenegar',
        // Without the key: the client shows its base address in its own errors.
        baseUrl: baseUrl ?? SMS_KAVENEGAR_BASE_URL,
        // A third party: no correlation id, no baggage; the API key goes in the path.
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

  /** Reads the account and its credit (`account/info`), which proves the API key; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await this._post(native, { method: 'account/info.json', fields: {}, signal, op: 'ping' });
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { template } = wire;
    if (template !== undefined) {
      return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
        const fields = {
          ...template.data,
          receptor: this._receptorOf(to),
          template: template.id,
          type: 'sms',
        };
        const answer = await this._post(native, {
          method: 'verify/lookup.json',
          fields,
          signal: each,
          op: 'send',
        });
        const [result] = this._resultsOf([to], answer);
        return result ?? this._fail(SmsProviderError, 'send');
      });
    }
    const answer = await this._post(native, {
      method: 'sms/send.json',
      fields: this._fieldsOf(wire),
      signal,
      op: 'send',
    });
    return { results: this._resultsOf(wire.to, answer) };
  }

  /** The class of an error that is not one of the SMS classes yet; every error has one. */
  protected errorClassOf(e: unknown): SmsErrorClass {
    // The signal of the send ran out, or the client's own limit.
    if (e instanceof HttpClientTimeoutError || e instanceof HttpClientCanceledError) {
      return SmsTimeoutError;
    }
    if (e instanceof HttpClientNetworkError) {
      return SmsUnavailableError;
    }
    if (!(e instanceof BaseError)) {
      return SmsProviderError;
    }
    const byCode = CODES[this._errorCodeOf(e) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return (
      (typeof status === 'number' ? this.classOfStatus(status) : undefined) ?? SmsProviderError
    );
  }

  /** Kavenegar's code of an error, `kavenegar-<code>`, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._errorCodeOf(e) : undefined;
    return code === undefined || code === OK ? undefined : `kavenegar-${code}`;
  }

  /**
   * Posts a form to a method of the API, with the key in the path; answers `entries`. A failed call
   * throws the SMS error of its code, never the client's error.
   * @throws {SmsProviderError} for a code the docs do not list, or an answer without one.
   */
  private async _post(native: HttpClient, call: KavenegarCall): Promise<unknown> {
    const { method, fields, signal, op } = call;
    const path = `v1/${encodeURIComponent(this.resolved().apiKey.trim())}/${method}`;
    let answer: unknown;
    try {
      const { body } = await native.post(path, new URLSearchParams(fields).toString(), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        signal,
        retry: false,
      });
      answer = this._parsedOf(body);
    } catch (e) {
      // Mapped here, so the client's error, which holds the address, goes no further.
      throw this.mapError(e, op);
    }
    const code = this._codeOf(answer);
    if (code !== OK) {
      const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
      return this._fail(cls, op, code === undefined ? undefined : `kavenegar-${code}`);
    }
    return typeof answer === 'object' && answer !== null && 'entries' in answer
      ? answer.entries
      : undefined;
  }

  /** Throws an error of the driver's own, with its reason. */
  private _fail(cls: SmsErrorClass, op: string, reason?: string): never {
    throw new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(reason === undefined ? {} : { reason }),
    });
  }

  /**
   * The error of the system under an error (`ECONNREFUSED`), the innermost with a network code;
   * never one of the client's own.
   */
  private _systemErrorOf(e: unknown, depth = 0): Error | undefined {
    if (!(e instanceof Error) || depth > 5) {
      return undefined;
    }
    for (const cause of e instanceof BaseError ? e.$causes : [e.cause]) {
      const found = this._systemErrorOf(cause, depth + 1);
      if (found !== undefined) {
        return found;
      }
    }
    return e instanceof BaseError || networkErrors.codeOf(e) === undefined ? undefined : e;
  }

  /** Whether an error shows the API key anywhere, as it is or as the path holds it. */
  private _holdsKey(e: Error): boolean {
    const key = this.resolved().apiKey.trim();
    const text = inspect(e, { depth: 10, showHidden: true, maxStringLength: null });
    return text.includes(key) || text.includes(encodeURIComponent(key));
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
      if (!this._isTemplate(wire.template)) {
        refuse('template');
      }
      if (wire.sendAt !== undefined) {
        // `verify/lookup` sends at once.
        refuse('send-at');
      }
    } else {
      // Counted in code points.
      if (Array.from(wire.text ?? '').length > SMS_KAVENEGAR_MAX_TEXT) {
        refuse('text');
      }
      if (wire.to.length > SMS_KAVENEGAR_MAX_RECIPIENTS) {
        refuse('to');
      }
      if (wire.from?.kind === 'alphanumeric') {
        // A sender is a line of the account, a number.
        refuse('from');
      }
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      refuse('validity');
    }
  }

  /** Whether `verify/lookup` takes a template's values: its names, their lengths and spaces. */
  private _isTemplate(template: SmsTemplate): boolean {
    const data = Object.entries(template.data ?? {});
    return (
      (template.data?.['token'] ?? '') !== '' &&
      data.every(([name, value]) => {
        const spaces = TOKENS.get(name);
        return (
          spaces !== undefined &&
          Array.from(value).length <= MAX_TOKEN &&
          // Any other white space (a line break) is refused by the API (431).
          !/[^\S ]/.test(value) &&
          value.split(' ').length - 1 <= spaces
        );
      })
    );
  }

  /** The fields of `sms/send`; the line of the account sends a message without a sender. */
  private _fieldsOf(wire: WireSms): Record<string, string> {
    const { from, sendAt } = wire;
    return {
      receptor: wire.to.map((to) => this._receptorOf(to)).join(','),
      message: wire.text ?? '',
      ...(from === undefined ? {} : { sender: from.value }),
      // Unix time in whole seconds, never before the time asked for.
      ...(sendAt === undefined ? {} : { date: String(Math.ceil(sendAt.getTime() / 1000)) }),
    };
  }

  /** A recipient as the API takes it: `00`, the country code and the number. */
  private _receptorOf(to: string): string {
    return `00${to.slice(1)}`;
  }

  /**
   * The result of every recipient, by its number; one the answer leaves out is not taken for
   * accepted.
   * @throws {SmsProviderError} when no recipient was accepted and the answer does not say what
   * became of one of them: it may have been sent.
   * @throws {SmsRejectedError} when every recipient was refused.
   */
  private _resultsOf(
    recipients: readonly string[],
    answer: unknown,
  ): readonly SmsRecipientResult[] {
    const entries = (Array.isArray(answer) ? answer : [answer]).filter(
      (i: unknown): i is KavenegarEntry => typeof i === 'object' && i !== null,
    );
    const results = recipients.map((to): SmsRecipientResult => {
      const own = entries.filter((i) => this._isNumberOf(this._textOf(i.receptor), to));
      // A number answered twice was taken when one of its answers says so.
      const taken = own.find((i) => TAKEN.has(this._textOf(i.status) ?? ''));
      const messageId = this._textOf(taken?.messageid);
      if (messageId !== undefined) {
        return { to, isAccepted: true, messageId };
      }
      const status = this._textOf(own[0]?.status);
      if (own.length === 0 || !own.every((i) => REFUSED.has(this._textOf(i.status) ?? ''))) {
        return { to, isAccepted: false, reason: NOT_ANSWERED };
      }
      return { to, isAccepted: false, reason: `status-${status ?? ''}` };
    });
    if (results.every((r) => !r.isAccepted)) {
      return results.some((r) => r.reason === NOT_ANSWERED)
        ? this._fail(SmsProviderError, 'send', NOT_ANSWERED)
        : this._fail(SmsRejectedError, 'send', results[0]?.reason);
    }
    return results;
  }

  /** Whether a number of an answer is a recipient: with or without `00`, `+`, or from Iran's `0`. */
  private _isNumberOf(receptor: string | undefined, to: string): boolean {
    const digits = (receptor ?? '').replace(/\D/g, '').replace(/^00/, '');
    const number = to.slice(1);
    if (digits === number) {
      return true;
    }
    return number.startsWith('98') && digits.replace(/^0/, '') === number.slice(2);
  }

  /**
   * The code of a failed call: `return.status` of its body, else its status in the 4xx, which
   * Kavenegar gives the same number.
   */
  private _errorCodeOf(e: BaseError): string | undefined {
    const code = this._codeOf(this._parsedOf(e.sensitive['body']));
    const status = e.params['status'];
    return (
      code ??
      (typeof status === 'number' && status >= 400 && status < 500 && CODES[String(status)]
        ? String(status)
        : undefined)
    );
  }

  /** `return.status` of an answer, as text. */
  private _codeOf(answer: unknown): string | undefined {
    const result =
      typeof answer === 'object' && answer !== null && 'return' in answer
        ? answer.return
        : undefined;
    return typeof result === 'object' && result !== null && 'status' in result
      ? this._textOf(result.status)
      : undefined;
  }

  /** A body as an object: one of another content type comes as text. */
  private _parsedOf(body: unknown): unknown {
    if (typeof body !== 'string') {
      return body;
    }
    try {
      return JSON.parse(body) as unknown;
    } catch {
      return undefined;
    }
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text !== '' ? text : undefined;
  }
}
