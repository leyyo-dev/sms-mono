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
  smsSegmentTool,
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
  SMS_SENDPK_BASE_URL,
  SmsSendpkConfig,
  type SmsSendpkOptions,
} from './config/sendpk.config.ts';

/** The setup of `SmsSendpk`: `.configure(...)`, `.attach()`. */
export class SmsSendpkSetup extends SmsSetup<SmsSendpk, SmsSendpkOptions> {}

/** SendPK's status codes, the number an answer starts with when it is not `OK`. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '1': SmsAuthenticationError, // the API key is not valid or expired, or the account is disabled
  '2': SmsAuthenticationError, // the API key is empty
  '4': SmsRejectedError, // the sender ID is empty
  '5': SmsInvalidNumberError, // the recipient is empty
  '6': SmsRejectedError, // the message is empty
  '7': SmsInvalidNumberError, // the recipient is not valid
  '8': SmsQuotaError, // not enough credit
  '9': SmsRejectedError, // the SMS was rejected
  '12': SmsRejectedError, // the request was rejected, its reason next to the code
};

/** An answer that took the message: `OK ID:29346`. */
const TAKEN = /^OK\s+ID:\s*(\w+)/;

/** The code an answer starts with (`7`, `12:reason`); not the start of a longer number. */
const CODE = /^(\d{1,2})(?![\d.,])/;

/** The balance: a plain number. */
const CREDIT = /^-?[\d,]+(\.\d+)?$/;

/** The answers of the balance that are taken for the code of a refused key, not for a credit. */
const KEY_CODES: ReadonlySet<string> = new Set(['1', '2']);

/** The reason of a send whose answer does not say what became of the message. */
const NOT_ANSWERED = 'not-answered';

/**
 * SendPK (Pakistan) over its HTTP API (`POST /api/sms.php`, a form), through `HttpClient` of
 * `@leyyo/http`, without an SDK. `SmsSendpk.configure(SMS_SENDPK_CONFIG)` reads `SMS_SENDPK_*`,
 * `.configure({ apiKey, from })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * SendPK sends only its approved templates, so a `text` is refused. A bulk call drops invalid
 * numbers without a word, so every recipient has a call, and an id, of its own. Send times and
 * validities are refused, references and tags dropped. Opening makes no call; `ping` reads the
 * balance. SendPK calls no address with delivery reports, so there are none.
 */
export class SmsSendpk extends SmsBase<HttpClient, SmsSendpkOptions> {
  /** The setup of a SendPK connection; `main` without a name. */
  static create(name?: string): SmsSendpkSetup {
    return new SmsSendpkSetup(
      name,
      (settings, n, _library, hooks) => new SmsSendpk(n, settings, hooks),
      SmsSendpkConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSendpkOptions, SmsSendpkOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('sendpk', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSendpkOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.sendpk.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.sendpk.missing-credentials',
        'A SendPK connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SendPK takes the API key of the account with every call; it is shown in the dashboard under "Profile", "API Key".',
          fix: 'Give SMS_SENDPK_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'sendpk',
        baseUrl: baseUrl ?? SMS_SENDPK_BASE_URL,
        // A third party: no correlation id, no baggage; the API key goes in the body.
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
   * Reads the balance of the account (`/api/balance.php`), which proves the API key; it sends
   * nothing. The balance and an error are both a number, so exactly `1` or `2` is read as the code
   * of a refused key, any other number as a credit.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const text = await this._post(native, 'api/balance.php', {}, signal);
    if (!CREDIT.test(text) || KEY_CODES.has(text)) {
      throw this._failureOf(text, 'ping');
    }
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const fields = this._fieldsOf(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const mobile = to.slice(1);
      const text = await this._post(native, 'api/sms.php', { ...fields, mobile }, each);
      const messageId = TAKEN.exec(text)?.[1];
      if (messageId === undefined) {
        throw this._failureOf(text, 'send');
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
    const byCode = CODES[this._codeOf(this._textOf(e.sensitive['body'])) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** SendPK's code of an error, `sendpk-<code>`, when it is a known one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code =
      e instanceof BaseError ? this._codeOf(this._textOf(e.sensitive['body'])) : undefined;
    return code === undefined || CODES[code] === undefined ? undefined : `sendpk-${code}`;
  }

  /**
   * The fields every recipient of a message shares.
   * @throws {SmsInvalidError} with the `field`, for what the API cannot take.
   */
  private _fieldsOf(wire: WireSms): Record<string, string> {
    const { from, template } = wire;
    if (template === undefined) {
      // Free text is no longer accepted: the wording is that of an approved template.
      return this._refuse('text');
    }
    if (from === undefined || from.kind === 'phone') {
      // An approved name or short code, required on every message.
      return this._refuse('from');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    return {
      sender: from.value,
      template_id: template.id,
      message: JSON.stringify(template.data ?? {}),
      ...(this._isUnicode(template) ? { type: 'unicode' } : {}),
      ...(this.resolved().ported === true ? { ported: '1' } : {}),
    };
  }

  /** Whether a message needs `type=unicode`: the option, or a value GSM-7 cannot hold. */
  private _isUnicode(template: SmsTemplate): boolean {
    const values = Object.values(template.data ?? {}).join('');
    return this.resolved().unicode === true || smsSegmentTool.of(values).encoding === 'ucs-2';
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /** Posts a form with the API key, never in the address; answers the line of the answer. */
  private async _post(
    native: HttpClient,
    path: string,
    fields: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<string> {
    const form = new URLSearchParams({ api_key: this.resolved().apiKey.trim(), ...fields });
    const { body } = await native.post(path, form.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
      retry: false,
    });
    return this._textOf(body);
  }

  /**
   * The error of an answer that took no message (with a `200`): the class of its code;
   * `SmsProviderError` for an unknown one or none, since the message may have gone.
   */
  private _failureOf(text: string, op: string): BaseError {
    const code = this._codeOf(text);
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      reason: code === undefined ? NOT_ANSWERED : `sendpk-${code}`,
      // The words next to the code.
      $sensitive: { body: text },
    });
  }

  /** The code an answer starts with, as text. */
  private _codeOf(text: string): string | undefined {
    return CODE.exec(text)?.[1];
  }

  /** A body as text, whatever type the answer named: a line alone may come as a number. */
  private _textOf(body: unknown): string {
    const text = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    return typeof text === 'string' || typeof text === 'number' ? String(text).trim() : '';
  }
}
