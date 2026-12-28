import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsSettings,
  type SmsTransport,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
  OidcAnswerError,
  oidcClientCredentials,
  OidcTokenRefusedError,
} from '@leyyo/http';
import {
  SMS_SENDPULSE_BASE_URL,
  SmsSendpulseConfig,
  type SmsSendpulseOptions,
} from './config/sendpulse.config.ts';

/** The setup of `SmsSendpulse`: `.configure(...)`, `.attach()`. */
export class SmsSendpulseSetup extends SmsSetup<SmsSendpulse, SmsSendpulseOptions> {}

/** The token endpoint, below the address of the API. */
const TOKEN_PATH = 'oauth/access_token';

/** The reason of a recipient SendPulse counted among the `exceptions` of a campaign. */
const EXCEPTION = 'exception';

/**
 * The classes of SendPulse's error codes a send may get, from the one table of its whole API. The
 * codes of e-mail are left out; 400 and 502 of them would read as statuses.
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '8': SmsRejectedError, // no data
  '11': SmsRejectedError, // no recipients
  '701': SmsRejectedError, // no sender
  '704': SmsRejectedError, // the sender is not found
  '707': SmsQuotaError, // the balance is used up
  '708': SmsQuotaError, // more recipients than the plan has
  '721': SmsRejectedError, // an empty message
  '799': SmsRejectedError, // the form of the date
  '800': SmsRejectedError, // an invalid operation
  '901': SmsRejectedError, // no sender name
  '1003': SmsRejectedError, // the sender does not exist
  '2020202020': SmsQuotaError, // more than 10 requests per second
};

/**
 * SendPulse over its SMS API (`POST /sms/send`), through `HttpClient` of `@leyyo/http`, without an
 * SDK: one campaign per recipient, the token of the account's OAuth 2.0 client credentials as
 * Bearer. `SmsSendpulse.configure(SMS_SENDPULSE_CONFIG)` reads `SMS_SENDPULSE_*`,
 * `.configure({ clientId, clientSecret, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * SendPulse only counts the numbers it did not take, without naming them, so every recipient gets
 * a campaign of its own. Templates, send times and validities are refused, a reference and tags
 * dropped. Opening makes no call; `ping` reads the balance. SendPulse documents no delivery
 * callback for SMS, so there are no delivery reports.
 */
export class SmsSendpulse extends SmsBase<HttpClient, SmsSendpulseOptions> {
  /** The setup of a SendPulse connection; `main` without a name. */
  static create(name?: string): SmsSendpulseSetup {
    return new SmsSendpulseSetup(
      name,
      (settings, n, _library, hooks) => new SmsSendpulse(n, settings, hooks),
      SmsSendpulseConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSendpulseOptions, SmsSendpulseOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('sendpulse', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSendpulseOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call. The token is taken on the first send or ping.
   * @throws {DeveloperError} `leyyo.sms.sendpulse.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { clientId, clientSecret, callTimeoutMs } = this.resolved();
    if (!clientId || clientId.trim() === '' || !clientSecret || clientSecret.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.sendpulse.missing-credentials',
        'A SendPulse connection needs the client ID and the client secret of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The driver trades the client credentials of the account for an access token (OAuth 2.0); SendPulse shows both under Settings > API > Client credentials.',
          fix: 'Give SMS_SENDPULSE_CLIENT_ID and SMS_SENDPULSE_CLIENT_SECRET.',
        },
      );
    }
    const baseUrl = this.resolved().baseUrl ?? SMS_SENDPULSE_BASE_URL;
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    const token = oidcClientCredentials({
      tokenUrl: `${baseUrl.replace(/\/+$/, '')}/${TOKEN_PATH}`,
      clientId: clientId.trim(),
      clientSecret: clientSecret.trim(),
      // SendPulse takes the credentials as fields of the body.
      clientAuth: 'post',
    });
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'sendpulse',
        baseUrl,
        // A third party: no correlation id, no baggage; only its own token.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider: this.preparedToken(token),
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
   * Reads the balance of the account (`GET /user/balance/detail`), which proves the credentials;
   * it sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('user/balance/detail', { signal, retry: false });
    const answer = this._objectOf(body);
    if (answer?.['balance'] === undefined) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const sender = this._check(wire);
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post('sms/send', this._bodyOf(wire, sender, to), {
        signal: each,
        retry: false,
      });
      return { to, isAccepted: true, messageId: this._campaignOf(this._objectOf(body)) };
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
    // The token endpoint refused the client credentials, or answered no token.
    if (e instanceof OidcTokenRefusedError) {
      return e.params['status'] === 429 ? SmsQuotaError : SmsAuthenticationError;
    }
    if (e instanceof OidcAnswerError) {
      return SmsProviderError;
    }
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const byCode = CODES[this._codeOf(this._objectOf(e.sensitive['body'])) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** SendPulse's `error_code` (`707`), when the answer has one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(this._objectOf(e.sensitive['body'])) : undefined;
  }

  /**
   * What the API cannot take, refused before the call; answers the sender.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): string {
    const { from } = wire;
    if (wire.template !== undefined) {
      // A campaign takes a text.
      return this._refuse('template');
    }
    if (from === undefined || from.kind === 'phone') {
      // `sender` is required: a sender id of at most 11 characters.
      return this._refuse('from');
    }
    if (wire.sendAt !== undefined) {
      // `date` names no time zone, so a message could go hours off.
      return this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // A campaign has no validity.
      return this._refuse('validity');
    }
    return from.value;
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /** The body of a campaign to one recipient. */
  private _bodyOf(wire: WireSms, sender: string, to: string): Record<string, unknown> {
    const { route = {} } = this.resolved();
    return {
      sender,
      // International, without `+`.
      phones: [to.replace(/^\+/, '')],
      body: wire.text ?? '',
      ...(Object.keys(route).length === 0 ? {} : { route }),
    };
  }

  /**
   * The id of the campaign, when SendPulse took its recipient.
   * @throws {SmsRejectedError} when it is counted among the `exceptions`; the error of
   * `_failureOf` for an answer that is no success, or does not say that the message goes.
   */
  private _campaignOf(answer: Readonly<Record<string, unknown>> | undefined): string {
    const id = this._textOf(answer?.['campaign_id']);
    if (answer?.['result'] !== true || this._codeOf(answer) !== undefined) {
      throw this._failureOf(answer, 'send');
    }
    const counters = this._objectOf(answer['counters']);
    if (counters !== undefined && !(Number(counters['sends']) > 0)) {
      if (Number(counters['sends']) === 0 && Number(counters['exceptions']) > 0) {
        throw new SmsRejectedError({
          connection: this.name,
          driver: this.tech,
          op: 'send',
          reason: EXCEPTION,
        });
      }
      throw this._failureOf(answer, 'send');
    }
    if (id === undefined) {
      throw this._failureOf(answer, 'send');
    }
    return id;
  }

  /**
   * The error of an answer that is no success (with a `200`): the class of its code, else
   * `SmsProviderError`, since the message may have gone.
   */
  private _failureOf(answer: Readonly<Record<string, unknown>> | undefined, op: string): BaseError {
    const code = this._codeOf(answer);
    const cls = CODES[code ?? ''] ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
    });
  }

  /** The `error_code` of an answer, as text; only a number above 0 is one. */
  private _codeOf(answer: Readonly<Record<string, unknown>> | undefined): string | undefined {
    const code = this._textOf(answer?.['error_code']);
    return code !== undefined && /^[1-9]\d{0,9}$/.test(code) ? code : undefined;
  }

  /**
   * An answer as an object, whatever content type it came with; some SMS answers of the docs are
   * a list of one object.
   */
  private _objectOf(body: unknown): Readonly<Record<string, unknown>> | undefined {
    let value = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        return undefined;
      }
    }
    if (Array.isArray(value) && value.length === 1) {
      value = value[0] as unknown;
    }
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : undefined;
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }
}
