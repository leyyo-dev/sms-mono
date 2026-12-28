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
  SMS_JUSIBE_BASE_URL,
  SmsJusibeConfig,
  type SmsJusibeOptions,
} from './config/jusibe.config.ts';

/** The setup of `SmsJusibe`: `.configure(...)`, `.attach()`. */
export class SmsJusibeSetup extends SmsSetup<SmsJusibe, SmsJusibeOptions> {}

/** A Nigerian number in E.164: its ten digits after the country code. */
const NIGERIAN = /^\+234(\d{10})$/;

/** The reason of a send whose answer does not say what became of the message. */
const NOT_ANSWERED = 'not-answered';

/**
 * Jusibe (Nigeria) over its HTTP API (`POST https://jusibe.com/smsapi/send_sms`, a form), through
 * `HttpClient` of `@leyyo/http`, without an SDK: the public key and the access token of the account
 * as Basic. `SmsJusibe.configure(SMS_JUSIBE_CONFIG)` reads `SMS_JUSIBE_*`,
 * `.configure({ publicKey, accessToken, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Only Nigerian numbers, and an alphanumeric sender on every message. Jusibe's bulk call answers
 * one id and never says which numbers it dropped, so every recipient has a call, and an id, of its
 * own. Templates, send times and validities are refused, references and tags dropped. Opening makes
 * no call; `ping` reads the credits. Jusibe calls no address with delivery reports, so there are
 * none.
 */
export class SmsJusibe extends SmsBase<HttpClient, SmsJusibeOptions> {
  /** The setup of a Jusibe connection; `main` without a name. */
  static create(name?: string): SmsJusibeSetup {
    return new SmsJusibeSetup(
      name,
      (settings, n, _library, hooks) => new SmsJusibe(n, settings, hooks),
      SmsJusibeConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsJusibeOptions, SmsJusibeOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('jusibe', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsJusibeOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.jusibe.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { baseUrl, callTimeoutMs } = this.resolved();
    const user = this.resolved().publicKey.trim();
    const password = this.resolved().accessToken.trim();
    if (user === '' || password === '') {
      throw new DeveloperError(
        'leyyo.sms.jusibe.missing-credentials',
        'A Jusibe connection needs the public key and the access token of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Jusibe takes the public key and the access token of the account, shown on the "API Keys" page of its control panel, as the username and password of Basic.',
          fix: 'Give SMS_JUSIBE_PUBLIC_KEY and SMS_JUSIBE_ACCESS_TOKEN.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'jusibe',
        baseUrl: baseUrl ?? SMS_JUSIBE_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user, password },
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
   * Reads the SMS credits of the account (`POST /get_credits`), which proves the credentials; it
   * sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const answer = await this._post(native, 'get_credits', {}, signal);
    if (this._textOf(answer?.['sms_credits']) === undefined) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const { from, text = '' } = this._checked(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const fields = { to: to.replace(NIGERIAN, '0$1'), from, message: text };
      const answer = await this._post(native, 'send_sms', fields, each);
      const messageId = this._textOf(answer?.['message_id']);
      if (this._textOf(answer?.['status'])?.toLowerCase() !== 'sent' || messageId === undefined) {
        throw this._failureOf(answer, 'send');
      }
      const credits = Number(answer?.['sms_credits_used']);
      return {
        to,
        isAccepted: true,
        messageId,
        // One credit is one message of 160 characters.
        ...(Number.isInteger(credits) && credits > 0 ? { segments: credits } : {}),
      };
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
    // Jusibe documents no codes, only 401 and 400.
    const status = e instanceof BaseError ? e.params['status'] : undefined;
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * The sender and the text of a message the API can take.
   * @throws {SmsInvalidError} with the `field`, before the call.
   */
  private _checked(wire: WireSms): { readonly from: string; readonly text: string | undefined } {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    const { from } = wire;
    if (wire.template !== undefined) {
      // The API has no templates.
      refuse('template');
    }
    if (wire.sendAt !== undefined) {
      // The API sends at once.
      refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      refuse('validity');
    }
    if (!wire.to.every((to) => NIGERIAN.test(to))) {
      // Jusibe reaches only the networks of Nigeria.
      refuse('to');
    }
    if (from?.kind !== 'alphanumeric') {
      // Required, and never a number.
      return refuse('from');
    }
    return { from: from.value, text: wire.text };
  }

  /** Posts a form, never with anything in the address; answers the JSON object. */
  private async _post(
    native: HttpClient,
    path: string,
    fields: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<Readonly<Record<string, unknown>> | undefined> {
    const { body } = await native.post(path, new URLSearchParams(fields).toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      signal,
      retry: false,
    });
    return this._jsonOf(body);
  }

  /** The error of an answer with a `200` that is not the documented one: the message may have gone. */
  private _failureOf(answer: unknown, op: string): BaseError {
    return new SmsProviderError({
      connection: this.name,
      driver: this.tech,
      op,
      reason: NOT_ANSWERED,
      $sensitive: { body: answer },
    });
  }

  /** A JSON answer as an object, whatever content type it came with; `undefined` for none. */
  private _jsonOf(body: unknown): Readonly<Record<string, unknown>> | undefined {
    let value = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null
      ? (value as Readonly<Record<string, unknown>>)
      : undefined;
  }

  /** A text or a number as text; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }
}
