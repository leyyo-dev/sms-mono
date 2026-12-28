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
import { SMS_SMSIR_BASE_URL, SmsSmsirConfig, type SmsSmsirOptions } from './config/smsir.config.ts';

/** The setup of `SmsSmsir`: `.configure(...)`, `.attach()`. */
export class SmsSmsirSetup extends SmsSetup<SmsSmsir, SmsSmsirOptions> {}

/** The most recipients of a text (`mobiles`; error 105 above it). */
export const SMS_SMSIR_MAX_RECIPIENTS = 100;

/** The nearest `sendDateTime`: one hour ahead. */
const MIN_SCHEDULE_MS = 60 * 60 * 1000;

/** The farthest `sendDateTime`: 365 days ahead. */
const MAX_SCHEDULE_MS = 365 * 24 * 60 * 60 * 1000;

/** The longest value of a template, in characters (error 114 above it). */
const MAX_VALUE = 25;

/** A mobile number of Iran in E.164. */
const MOBILE = /^\+989\d{9}$/;

/** A line number: digits, and few enough for a JSON number to hold them exactly. */
const LINE = /^[1-9]\d{0,14}$/;

/** The id of a template: a whole number. */
const TEMPLATE = /^[1-9]\d{0,14}$/;

/** The form of a status code of the API. */
const CODE = /^\d{1,6}$/;

/** The status of a call that succeeded. */
const OK = '1';

/** The classes of the API's status codes (`status` of the answer). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '0': SmsProviderError, // a problem in the system, contact the support
  '10': SmsAuthenticationError, // the API key is not valid
  '11': SmsAuthenticationError, // the API key is not active
  '12': SmsAuthenticationError, // the API key is limited to other IP addresses
  '13': SmsAuthenticationError, // the account is not active
  '14': SmsAuthenticationError, // the account is suspended
  '20': SmsQuotaError, // too many requests
  '101': SmsRejectedError, // the line number is not valid
  '102': SmsQuotaError, // not enough credit
  '103': SmsRejectedError, // an empty text
  '104': SmsInvalidNumberError, // a wrong mobile number
  '105': SmsRejectedError, // more than 100 mobile numbers
  '106': SmsRejectedError, // more than 100 texts
  '107': SmsRejectedError, // no mobile number
  '108': SmsRejectedError, // no text
  '109': SmsRejectedError, // the send time is not valid
  '110': SmsRejectedError, // the numbers and the texts differ in count
  '111': SmsRejectedError, // no sending with this id
  '112': SmsRejectedError, // nothing to delete
  '113': SmsRejectedError, // the template is not found
  '114': SmsRejectedError, // a value of the template has more than 25 characters
  '115': SmsRejectedError, // the number is in the blacklist of the system
  '116': SmsRejectedError, // a parameter without a name
  '117': SmsRejectedError, // the text is not approved
  '118': SmsQuotaError, // more messages than allowed
  '119': SmsAuthenticationError, // the plan has no custom templates
  '123': SmsAuthenticationError, // the line must be activated
};

/** The reason of a recipient in SMS.ir's blacklist (an id of `0`). */
const BLACKLISTED = 'blacklisted';

/** The reason of a recipient with a `null` id: a wrong number, or a text that is too long. */
const NOT_VALID = 'invalid-number-or-text';

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/** An object of an answer, its fields unread. */
type Fields = Readonly<Record<string, unknown>>;

/**
 * SMS.ir (Iran) over its REST API v1 (`POST /send/bulk`), through `HttpClient` of `@leyyo/http`,
 * without an SDK. `SmsSmsir.configure(SMS_SMSIR_CONFIG)` reads `SMS_SMSIR_*`,
 * `.configure({ apiKey, lineNumber })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * A text goes as one call to at most 100 Iranian mobile numbers, answered with an id per number in
 * the order sent; a template goes through `POST /send/verify`, one number per call. A sender and a
 * validity are refused, a reference and tags dropped. Opening makes no call; `ping` reads the
 * credit. SMS.ir documents no delivery webhook, so there are no delivery reports.
 */
export class SmsSmsir extends SmsBase<HttpClient, SmsSmsirOptions> {
  /** The setup of an SMS.ir connection; `main` without a name. */
  static create(name?: string): SmsSmsirSetup {
    return new SmsSmsirSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsir(n, settings, hooks),
      SmsSmsirConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmsirOptions, SmsSmsirOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsir', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmsirOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsir.missing-credentials`,
   * `leyyo.sms.smsir.wrong-line-number`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, lineNumber, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smsir.missing-credentials',
        'An SMS.ir connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMS.ir takes an API key in the header X-API-KEY of every call; keys are made on the developer page of the panel.',
          fix: 'Give SMS_SMSIR_API_KEY.',
        },
      );
    }
    if (lineNumber !== undefined && !LINE.test(lineNumber.trim())) {
      throw new DeveloperError(
        'leyyo.sms.smsir.wrong-line-number',
        'The line number of an SMS.ir connection is digits only',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMS.ir takes the line as a number, at most 15 digits, as the panel lists it.',
          fix: 'Give SMS_SMSIR_LINE_NUMBER as the panel shows it: 30004505000017.',
        },
      );
    }
    const headers = { 'x-api-key': apiKey.trim() };
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsir',
        baseUrl: baseUrl ?? SMS_SMSIR_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => headers,
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Reads the credit of the account (`GET /credit`), which proves the API key; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('credit', {
      headers: { Accept: 'application/json' },
      signal,
      retry: false,
    });
    this._dataOf(body, 'ping');
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { template } = wire;
    if (template !== undefined) {
      const fields = this._templateOf(template);
      return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
        const body = { mobile: this._mobileOf(to), ...fields };
        const { messageId } = await this._post(native, 'send/verify', body, each);
        const id = this._idOf(messageId);
        if (id === undefined) {
          throw this._unknownOf();
        }
        return { to, isAccepted: true, messageId: id };
      });
    }
    const { packId, messageIds } = await this._post(
      native,
      'send/bulk',
      this._bulkOf(wire),
      signal,
    );
    return {
      results: this._resultsOf(wire.to, messageIds),
      ...(typeof packId === 'string' && packId !== '' ? { batchId: packId } : {}),
    };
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

  /** The API's status code of an error (`102`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === OK ? undefined : code;
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const { template, sendAt } = wire;
    if (wire.from !== undefined || (template === undefined && !this.resolved().lineNumber)) {
      // The sender is the line of the connection; a template goes from a line of SMS.ir.
      this._refuse('from');
    }
    if (
      wire.to.some((to) => !MOBILE.test(to)) ||
      (template === undefined && wire.to.length > SMS_SMSIR_MAX_RECIPIENTS)
    ) {
      this._refuse('to');
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      this._refuse('validity');
    }
    if (sendAt !== undefined) {
      const ahead = this._secondsOf(sendAt) * 1000 - Date.now();
      if (template !== undefined || ahead < MIN_SCHEDULE_MS || ahead > MAX_SCHEDULE_MS) {
        // `send/verify` sends at once.
        this._refuse('send-at');
      }
    }
  }

  /** The body of `send/bulk`: one text to every number, from the line of the connection. */
  private _bulkOf(wire: WireSms): Fields {
    const { sendAt } = wire;
    return {
      lineNumber: Number(this.resolved().lineNumber),
      messageText: wire.text ?? '',
      mobiles: wire.to.map((to) => this._mobileOf(to)),
      ...(sendAt === undefined ? {} : { sendDateTime: this._secondsOf(sendAt) }),
    };
  }

  /**
   * The fields of a template of `send/verify`.
   * @throws {SmsInvalidError} for an id that is no number, no values (every template of SMS.ir has
   * one) or a value of more than 25 characters.
   */
  private _templateOf(template: SmsTemplate): Fields {
    const parameters = Object.entries(template.data ?? {}).map(([name, value]) => ({
      name,
      value,
    }));
    if (
      !TEMPLATE.test(template.id) ||
      parameters.length === 0 ||
      parameters.some((p) => Array.from(p.value).length > MAX_VALUE)
    ) {
      return this._refuse('template');
    }
    return { templateId: Number(template.id), parameters };
  }

  /** Posts to a method of the API; answers `data`. */
  private async _post(
    native: HttpClient,
    path: string,
    fields: Fields,
    signal: AbortSignal,
  ): Promise<Fields> {
    const { body } = await native.post(path, fields, {
      headers: { Accept: 'application/json' },
      signal,
      retry: false,
    });
    return this._fieldsOf(this._dataOf(body, 'send'));
  }

  /**
   * The `data` of an answer that succeeded.
   * @throws {BaseError} of the class of the status code of any other (with a `200`);
   * {SmsProviderError} for an unknown code or none.
   */
  private _dataOf(body: unknown, op: string): unknown {
    const answer = this._parsedOf(body);
    const code = this._codeOf(answer);
    if (code !== OK) {
      const cls = CODES[code ?? ''] ?? SmsProviderError;
      throw new cls({
        connection: this.name,
        driver: this.tech,
        op,
        reason: code ?? NOT_ANSWERED,
        $sensitive: { body: answer },
      });
    }
    return this._fieldsOf(answer)['data'];
  }

  /**
   * The result of every recipient: `messageIds` holds one entry per number, in the order sent, its
   * id, `0` for a number in the blacklist, or `null` for a wrong number or a text too long. A list
   * of another length says nothing about anyone.
   * @throws {SmsProviderError} when none was accepted and the answer does not say what became of
   * one of them: it may have been sent.
   */
  private _resultsOf(
    recipients: readonly string[],
    messageIds: unknown,
  ): readonly SmsRecipientResult[] {
    const ids: readonly unknown[] =
      Array.isArray(messageIds) && messageIds.length === recipients.length ? messageIds : [];
    const results = recipients.map((to, index): SmsRecipientResult => {
      const given = ids[index];
      const messageId = this._idOf(given);
      if (messageId !== undefined) {
        return { to, isAccepted: true, messageId };
      }
      const reason = given === 0 ? BLACKLISTED : given === null ? NOT_VALID : NOT_ANSWERED;
      return { to, isAccepted: false, reason };
    });
    if (results.every((r) => !r.isAccepted) && results.some((r) => r.reason === NOT_ANSWERED)) {
      throw this._unknownOf();
    }
    return results;
  }

  /** The error of an answer that does not say what became of a recipient. */
  private _unknownOf(): SmsProviderError {
    return new SmsProviderError({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      reason: NOT_ANSWERED,
    });
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /** A time in Unix seconds (UTC), rounded up: never before the time asked for. */
  private _secondsOf(time: Date): number {
    return Math.ceil(time.getTime() / 1000);
  }

  /** A number as SMS.ir takes it: without the country code (`9120000000`). */
  private _mobileOf(to: string): string {
    return to.slice(3);
  }

  /** The id of a message, a whole number above 0, as text. */
  private _idOf(value: unknown): string | undefined {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
      ? String(value)
      : undefined;
  }

  /** The `status` of an answer when it has the form of a code, whatever form its body came in. */
  private _codeOf(answer: unknown): string | undefined {
    const { status } = this._fieldsOf(this._parsedOf(answer));
    const code = typeof status === 'number' ? String(status) : status;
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
}
