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
  SMS_TAQNYAT_BASE_URL,
  SmsTaqnyatConfig,
  type SmsTaqnyatOptions,
} from './config/taqnyat.config.ts';

/** The setup of `SmsTaqnyat`: `.configure(...)`, `.attach()`. */
export class SmsTaqnyatSetup extends SmsSetup<SmsTaqnyat, SmsTaqnyatOptions> {}

/** The most recipients of one request (error 22 above). */
export const SMS_TAQNYAT_MAX_RECIPIENTS = 1000;

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/** The answer of `POST /v1/messages` and of the other calls. */
interface TaqnyatAnswer {
  readonly statusCode?: unknown;
  readonly messageId?: unknown;
  /** The numbers taken, as a text: `[966500000000,]`. */
  readonly accepted?: unknown;
  /** The numbers refused, as a text: `[]`. */
  readonly rejected?: unknown;
  /** The text of an error. */
  readonly message?: unknown;
  /** The code of an error; the documented examples have it only for the template errors. */
  readonly errorCode?: unknown;
}

/**
 * Taqnyat's error codes.
 * @see https://dev.taqnyat.sa/en/doc/sms/ "Error Code"
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '2': SmsQuotaError, // the balance is 0
  '3': SmsQuotaError, // the balance is not enough
  '6': SmsUnavailableError, // the SMS API does not respond (maintenance)
  '13': SmsAuthenticationError, // the sender name is not accepted
  '14': SmsAuthenticationError, // the sender name is not active
  '15': SmsInvalidNumberError, // the numbers are missing or incorrect
  '16': SmsRejectedError, // no sender name
  '17': SmsRejectedError, // no text
  '18': SmsAuthenticationError, // sending stopped by the support
  '21': SmsProviderError, // no data for this message
  '22': SmsRejectedError, // more than 1000 recipients
  '24': SmsAuthenticationError, // the sender name is expired
  '101': SmsAuthenticationError, // sending by API is disabled
  '102': SmsAuthenticationError, // the IP address is not authorized
  '103': SmsAuthenticationError, // the country is not authorized
  '104': SmsAuthenticationError, // a proxy may not send
  '130': SmsProviderError, // the lookup of the template failed at Taqnyat
  '131': SmsRejectedError, // the template does not exist or is not active
  '132': SmsRejectedError, // the variables of the template are wrongly set up
  '133': SmsRejectedError, // the format of the variables
  '134': SmsRejectedError, // the count of the variables
  '135': SmsRejectedError, // a missing variable
  '136': SmsRejectedError, // the value of a variable
  '137': SmsRejectedError, // a value that is too long
  '138': SmsRejectedError, // a value of another type
  '139': SmsRejectedError, // no company name for an awareness template
};

/**
 * The codes of the error texts, lower-cased: the documented answers of the errors below 130 carry
 * the text of the error table and no code.
 */
const CODE_OF_TEXT: Readonly<Partial<Record<string, string>>> = {
  'your balance is 0': '2',
  'your balance is not enough': '3',
  'sms-api not responding , please try again': '6',
  'sender name is not accepted': '13',
  'sender name not active': '14',
  'mobile(s) number(s) is not specified or incorrect': '15',
  'sender name is not specified': '16',
  'message text is not specified': '17',
  'sending sms stopped from support': '18',
  'no data for this msg': '21',
  'the number of recipients is greater than 1000': '22',
  'sender name is expired': '24',
  'sending by api is disabled': '101',
  'this ip not authorized to using the api': '102',
  'this country not authorized to using the api': '103',
  "you can't use proxy to send": '104',
};

/**
 * Taqnyat over its SMS API (`POST /v1/messages`), through `HttpClient` of `@leyyo/http`, without
 * an SDK: one JSON message to every recipient, the bearer token of an application of the account
 * in `Authorization`. `SmsTaqnyat.configure(SMS_TAQNYAT_CONFIG)` reads `SMS_TAQNYAT_*`,
 * `.configure({ token, from })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * Taqnyat answers one message id for the whole request and the numbers it took and refused.
 * Templates go by their name; a sender is required, a send time and a validity refused, a reference and tags
 * dropped. Opening makes no call; `ping` reads the balance of the account. It reads no delivery
 * reports: Taqnyat documents its callback without its fields.
 */
export class SmsTaqnyat extends SmsBase<HttpClient, SmsTaqnyatOptions> {
  /** Taqnyat's own sender in its API specification is `Taqnyat.sa`. */
  override readonly senderChars: readonly string[] = ['.'];

  /** The setup of a Taqnyat connection; `main` without a name. */
  static create(name?: string): SmsTaqnyatSetup {
    return new SmsTaqnyatSetup(
      name,
      (settings, n, _library, hooks) => new SmsTaqnyat(n, settings, hooks),
      SmsTaqnyatConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsTaqnyatOptions, SmsTaqnyatOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('taqnyat', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsTaqnyatOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.taqnyat.missing-token`.
   */
  protected open(): Promise<HttpClient> {
    const { token, baseUrl, callTimeoutMs } = this.resolved();
    if (!token || token.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.taqnyat.missing-token',
        'A Taqnyat connection needs the bearer token of an application',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Taqnyat takes the bearer token of an application of the account in the Authorization header of every call.',
          fix: 'Give SMS_TAQNYAT_TOKEN, the token of an application made under Developer, Application of the Taqnyat portal with the SMS service.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'taqnyat',
        baseUrl: baseUrl ?? SMS_TAQNYAT_BASE_URL,
        // A third party: no correlation id, no baggage; only its own token.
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
   * Reads the balance of the account (`GET /account/balance`), which proves the token; it sends
   * nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body: answer } = await native.get('account/balance', {
      signal,
      retry: false,
    });
    const body = this._parsedOf(answer);
    if (!this._isSuccess(body)) {
      throw this._failureOf(body, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body: answer } = await native.post('v1/messages', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const body = this._parsedOf(answer);
    if (!this._isSuccess(body)) {
      throw this._failureOf(body, 'send');
    }
    const results = this._resultsOf(wire, body);
    const id = this._textOf(body.messageId);
    if (id === undefined && results.some((r) => r.isAccepted)) {
      throw this._failureOf(body, 'send');
    }
    return { ...(id === undefined ? {} : { batchId: id }), results };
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

  /** Taqnyat's error code (`15`), when it is a known one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined || CODES[code] === undefined ? undefined : code;
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.from === undefined || wire.from.kind === 'phone') {
      // `sender` is required, and it is a sender name defined at the account.
      refuse('from');
    }
    if (wire.to.length > SMS_TAQNYAT_MAX_RECIPIENTS) {
      refuse('to');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      refuse('validity');
    }
    if (wire.sendAt !== undefined) {
      // `scheduledDatetime` names no time zone, and Taqnyat documents none: it could go hours off.
      refuse('send-at');
    }
  }

  /** The body of the send: the sender, every recipient, and the text or the template. */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { from, template } = wire;
    return {
      sender: from?.value,
      recipients: wire.to.map((to) => this._digitsOf(to)),
      ...(template === undefined
        ? { body: wire.text ?? '' }
        : {
            templateName: template.id,
            ...(template.data === undefined || Object.keys(template.data).length === 0
              ? {}
              : { variables: template.data }),
          }),
    };
  }

  /**
   * The result of every recipient, from the lists of numbers of the answer. When a list names
   * numbers in another form (the examples mask them, `966********`), an answer that refused none
   * and took as many as were sent took them all.
   * @throws {SmsProviderError} when no recipient was accepted and the answer does not tell about
   * one of them: it may have been sent.
   */
  private _resultsOf(wire: WireSms, body: TaqnyatAnswer): readonly SmsRecipientResult[] {
    const accepted = this._numbersOf(body.accepted);
    const rejected = this._numbersOf(body.rejected);
    const isAll = rejected.length === 0 && accepted.length === wire.to.length;
    const results = wire.to.map((to): SmsRecipientResult => {
      const number = this._digitsOf(to);
      const isAccepted = isAll || accepted.includes(number);
      if (isAccepted === rejected.includes(number)) {
        return { to, isAccepted: false, reason: NOT_ANSWERED };
      }
      return isAccepted ? { to, isAccepted } : { to, isAccepted, reason: 'rejected' };
    });
    if (results.every((r) => !r.isAccepted) && results.some((r) => r.reason === NOT_ANSWERED)) {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason: NOT_ANSWERED,
        $sensitive: { body },
      });
    }
    return results;
  }

  /** The numbers of a list of the answer: a text (`[966500000000,]`), or a JSON list. */
  private _numbersOf(list: unknown): readonly string[] {
    const text = Array.isArray(list) ? list.join(',') : typeof list === 'string' ? list : '';
    return text.match(/[\d*]+/g) ?? [];
  }

  /** Whether an answer (a 2xx) is no error: its own `statusCode`, when it has one, is a 2xx too. */
  private _isSuccess(body: unknown): body is TaqnyatAnswer {
    if (typeof body !== 'object' || body === null) {
      return false;
    }
    const { statusCode, errorCode } = body as TaqnyatAnswer;
    const status = statusCode === undefined ? 200 : Number(statusCode);
    return status >= 200 && status < 300 && this._textOf(errorCode) === undefined;
  }

  /** The error of an answer that is none of a success (also a `200`): its code first. */
  private _failureOf(answer: unknown, op: string): BaseError {
    const code = this._codeOf(answer);
    const byCode = code === undefined ? undefined : CODES[code];
    const status =
      typeof answer === 'object' && answer !== null && 'statusCode' in answer
        ? Number(answer.statusCode)
        : 0;
    const cls = byCode ?? (status === 401 ? SmsAuthenticationError : SmsProviderError);
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(byCode === undefined ? {} : { reason: code }),
      $sensitive: { body: answer },
    });
  }

  /** The error code of an answer: its `errorCode`, else the code of its text. */
  private _codeOf(answer: unknown): string | undefined {
    const value = this._parsedOf(answer);
    if (typeof value !== 'object' || value === null) {
      return undefined;
    }
    const { errorCode, message } = value as TaqnyatAnswer;
    const code = this._textOf(errorCode);
    if (code !== undefined || typeof message !== 'string') {
      return code;
    }
    const text = message
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/[\s.]+$/, '')
      .trim();
    return CODE_OF_TEXT[text];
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

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }

  /** A number as Taqnyat takes it: international, without `+` or `00`. */
  private _digitsOf(to: string): string {
    return to.replace(/^\+/, '');
  }
}
