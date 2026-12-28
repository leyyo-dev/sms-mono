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
  SMS_ASANAK_BASE_URL,
  SmsAsanakConfig,
  type SmsAsanakOptions,
} from './config/asanak.config.ts';

/** The setup of `SmsAsanak`: `.configure(...)`, `.attach()`. */
export class SmsAsanakSetup extends SmsSetup<SmsAsanak, SmsAsanakOptions> {}

/** A mobile number of Iran in E.164. */
const MOBILE = /^\+989\d{9}$/;

/** The id of a template: a whole number. */
const TEMPLATE = /^[1-9]\d{0,14}$/;

/** The form of a status code of the API. */
const CODE = /^\d{1,6}$/;

/** The status of a call that succeeded. */
const OK = '200';

/** A code with two meanings: a parameter that is not valid, or wrong credentials. */
const VALIDATION = '1008';

/** The message of `1008` for wrong credentials: "Username or Password is not valid." */
const CREDENTIALS = /username or password/i;

/** The classes of the API's status codes (`meta.status`), but `1008` for wrong credentials. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '429': SmsQuotaError, // too many requests
  '500': SmsProviderError, // an internal error, also sent with the HTTP status 400
  '1001': SmsRejectedError, // the template is not valid or active; the number is in the blacklist
  '1002': SmsAuthenticationError, // the source number is not active
  '1004': SmsProviderError, // an internal error
  '1005': SmsQuotaError, // the credit of the reseller is not enough
  '1006': SmsQuotaError, // the credit is not enough
  '1008': SmsRejectedError, // a parameter is not valid
  '1009': SmsQuotaError, // the daily limit of the web service
  '1010': SmsInvalidNumberError, // the destination is not valid
  '1012': SmsAuthenticationError, // the username or the password is not valid
  '1013': SmsRejectedError, // no promotional messages at this time of the day
  '1014': SmsRejectedError, // the source number may not send a link
  '1015': SmsAuthenticationError, // the password of the web service must be renewed
};

/** The classes of the HTTP statuses the error list gives one meaning, for an answer without a code. */
const STATUSES: Readonly<Partial<Record<number, SmsErrorClass>>> = {
  402: SmsQuotaError, // credit
  412: SmsQuotaError, // the daily limit
};

/** The reason of a send whose answer does not say what became of the message. */
const NOT_ANSWERED = 'not-answered';

/** An object of an answer, its fields unread. */
type Fields = Readonly<Record<string, unknown>>;

/** What every recipient of a message shares: the method and its fields. */
interface AsanakCall {
  /** `sendsms` for a text, `template` for a template. */
  readonly method: string;
  readonly fields: Fields;
}

/**
 * Asanak (Iran) over its web service v2 (`POST /webservice/v2rest/sendsms`), through `HttpClient`
 * of `@leyyo/http`, without an SDK. `SmsAsanak.configure(SMS_ASANAK_CONFIG)` reads `SMS_ASANAK_*`,
 * `.configure({ username, password, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * One Iranian mobile number per call, since the answer to several is a list of ids that names no
 * number; a template goes to `template`. A send time and a validity are refused, a reference and
 * tags dropped. Opening makes no call; `ping` reads the credit. Asanak pushes only received
 * messages, so there are no delivery reports.
 */
export class SmsAsanak extends SmsBase<HttpClient, SmsAsanakOptions> {
  /** The setup of an Asanak connection; `main` without a name. */
  static create(name?: string): SmsAsanakSetup {
    return new SmsAsanakSetup(
      name,
      (settings, n, _library, hooks) => new SmsAsanak(n, settings, hooks),
      SmsAsanakConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsAsanakOptions, SmsAsanakOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('asanak', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsAsanakOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.asanak.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, password, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || username.trim() === '' || !password || password.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.asanak.missing-credentials',
        'An Asanak connection needs the username and the password of the web service',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Asanak takes the username and the password of its web service in the body of every call.',
          fix: 'Give SMS_ASANAK_USERNAME and SMS_ASANAK_PASSWORD.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'asanak',
        baseUrl: baseUrl ?? SMS_ASANAK_BASE_URL,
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

  /** Reads the credit of the account (`getcredit`), which proves the credentials; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await this._post(native, { method: 'getcredit', fields: {} }, signal, 'ping');
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const { method, fields } = this._callOf(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const call = { method, fields: { ...fields, destination: this._destinationOf(to) } };
      const data = await this._post(native, call, each, 'send');
      const messageId = this._idOf(Array.isArray(data) ? data[0] : undefined);
      if (messageId === undefined) {
        // Taken without an id: the message may have gone.
        throw this._errorOf(SmsProviderError, 'send', NOT_ANSWERED);
      }
      return { to, isAccepted: true, messageId };
    });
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
    const byCode = this._classOf(e.sensitive['body'], status);
    if (byCode !== undefined) {
      return byCode;
    }
    return typeof status === 'number'
      ? (STATUSES[status] ?? this.classOfStatus(status))
      : undefined;
  }

  /** The API's status code of an error (`1006`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === OK ? undefined : code;
  }

  /**
   * The method and the fields every recipient of a message shares.
   * @throws {SmsInvalidError} with the `field`, for what the API cannot take.
   */
  private _callOf(wire: WireSms): AsanakCall {
    const { from, template } = wire;
    if (wire.to.some((to) => !MOBILE.test(to))) {
      this._refuse('to');
    }
    if (wire.sendAt !== undefined) {
      // `scheduled` names no time zone.
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      this._refuse('validity');
    }
    const { shouldSendToBlacklist } = this.resolved();
    const blacklist =
      shouldSendToBlacklist === undefined
        ? {}
        : { send_to_blacklist: shouldSendToBlacklist ? 1 : 0 };
    if (template !== undefined) {
      if (!TEMPLATE.test(template.id)) {
        this._refuse('template');
      }
      return {
        method: 'template',
        fields: {
          template_id: Number(template.id),
          parameters: template.data ?? {},
          ...blacklist,
        },
      };
    }
    if (from === undefined || from.kind === 'alphanumeric') {
      // A line of the account, a number, required on every text.
      return this._refuse('from');
    }
    return {
      method: 'sendsms',
      fields: { source: from.value.replace(/^\+/, ''), message: wire.text ?? '', ...blacklist },
    };
  }

  /**
   * Posts to a method of the web service with the credentials; answers `data`.
   * @throws {BaseError} of the class of the code of an answer that did not succeed (with a `200`);
   * {SmsProviderError} for an unknown code or none.
   */
  private async _post(
    native: HttpClient,
    call: AsanakCall,
    signal: AbortSignal,
    op: string,
  ): Promise<unknown> {
    const { username, password } = this.resolved();
    const { body } = await native.post(
      `webservice/v2rest/${call.method}`,
      { username, password, ...call.fields },
      { headers: { Accept: 'application/json' }, signal, retry: false },
    );
    const answer = this._parsedOf(body);
    const code = this._codeOf(answer);
    if (code !== OK) {
      const cls = this._classOf(answer) ?? SmsProviderError;
      throw this._errorOf(cls, op, code ?? NOT_ANSWERED);
    }
    return this._fieldsOf(answer)['data'];
  }

  /** The class of the status code of an answer; none for an unknown code or none. */
  private _classOf(answer: unknown, status?: unknown): SmsErrorClass | undefined {
    const code = this._codeOf(answer);
    if (code === VALIDATION) {
      const { message } = this._metaOf(answer);
      if (status === 401 || (typeof message === 'string' && CREDENTIALS.test(message))) {
        return SmsAuthenticationError;
      }
    }
    return CODES[code ?? ''];
  }

  /** An error of the driver's own, with its reason. */
  private _errorOf(cls: SmsErrorClass, op: string, reason: string): BaseError {
    return new cls({ connection: this.name, driver: this.tech, op, reason });
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /** A number as Asanak takes it: the national form of Iran (`09120000000`). */
  private _destinationOf(to: string): string {
    return `0${to.slice(3)}`;
  }

  /** The id of a message, digits and not 0, as text. */
  private _idOf(value: unknown): string | undefined {
    const id = typeof value === 'number' ? String(value) : value;
    return typeof id === 'string' && /^[1-9]\d*$/.test(id) ? id : undefined;
  }

  /** `meta.status` of an answer when it has the form of a code. */
  private _codeOf(answer: unknown): string | undefined {
    const { status } = this._metaOf(answer);
    const code = typeof status === 'number' ? String(status) : status;
    return typeof code === 'string' && CODE.test(code) ? code : undefined;
  }

  /** The `meta` of an answer, whatever form its body came in. */
  private _metaOf(answer: unknown): Fields {
    return this._fieldsOf(this._fieldsOf(this._parsedOf(answer))['meta']);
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
