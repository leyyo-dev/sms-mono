import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_VERIFY_CALL_TIMEOUT_MS,
  SmsVerifyAuthenticationError,
  SmsVerifyBase,
  SmsVerifyNotFoundError,
  SmsVerifyProviderError,
  SmsVerifyQuotaError,
  SmsVerifyRejectedError,
  SmsVerifySetup,
  SmsVerifyTimeoutError,
  SmsVerifyUnavailableError,
  type SmsVerifyChannel,
  type SmsVerifyCheck,
  type SmsVerifyErrorClass,
  type SmsVerifyHook,
  type SmsVerifySettings,
  type SmsVerifyStarted,
  type SmsVerifyStatus,
  type SmsVerifyTransport,
  type WireVerify,
} from '@leyyo/sms/verify';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SmsVerifyInfobipConfig,
  type SmsVerifyInfobipOptions,
} from '../config/infobip-verify.config.ts';

/** The setup of `SmsVerifyInfobip`: `.configure(...)`, `.attach()`. */
export class SmsVerifyInfobipSetup extends SmsVerifySetup<
  SmsVerifyInfobip,
  SmsVerifyInfobipOptions,
  SmsVerifyInfobipConfig
> {}

/** The answer of `POST /2fa/2/pin` (and `/voice`, `/email`): the id of the PIN and how it went. */
interface InfobipStarted {
  readonly pinId?: unknown;
  readonly smsStatus?: unknown;
  readonly ncStatus?: unknown;
}

/** The answer of `POST /2fa/2/pin/{pinId}/verify`. */
interface InfobipVerified {
  readonly verified?: unknown;
  readonly attemptsRemaining?: unknown;
  readonly pinError?: unknown;
}

/** The paths a PIN is sent through, by channel. */
const PATHS: Readonly<Record<SmsVerifyChannel, string>> = {
  sms: '2fa/2/pin',
  voice: '2fa/2/pin/voice',
  email: '2fa/2/pin/email',
};

/** `smsStatus` of a PIN whose message Infobip did not send. */
const NOT_SENT = 'MESSAGE_NOT_SENT';
/** `ncStatus` of a number the lookup found unreachable: the one case Infobip sends nothing. */
const NOT_REACHABLE = 'NC_DESTINATION_NOT_REACHABLE';

/** The statuses of the `pinError` of a PIN that was not verified. */
const PIN_ERRORS: Readonly<Partial<Record<string, SmsVerifyStatus>>> = {
  WRONG_PIN: 'pending', // another try is left, unless `attemptsRemaining` is 0
  TTL_EXPIRED: 'expired', // the time to live of the PIN ran out
  NO_MORE_PIN_ATTEMPTS: 'failed', // the tries of the application are used up
};

/** The error classes of Infobip's error codes (`requestError.serviceException.messageId`). */
const CODES: Readonly<Partial<Record<string, SmsVerifyErrorClass>>> = {
  UNAUTHORIZED: SmsVerifyAuthenticationError, // the credentials were refused
  FORBIDDEN: SmsVerifyAuthenticationError, // the key lacks the 2FA scope
  NOT_FOUND: SmsVerifyNotFoundError, // no such PIN
  TOO_MANY_REQUESTS: SmsVerifyQuotaError, // a limit of the application or the account
  BAD_REQUEST: SmsVerifyRejectedError, // a request Infobip cannot take
  GENERAL_ERROR: SmsVerifyProviderError, // Infobip failed
};

/**
 * Infobip 2FA over its API (`POST /2fa/2/pin`, `/2fa/2/pin/voice`, `/2fa/2/pin/email`,
 * `POST /2fa/2/pin/{pinId}/verify`), through `HttpClient` of `@leyyo/http`, without the SDK: JSON
 * bodies, authenticated with an API key (`Authorization: App <key>`, the client's `signer`) or
 * Basic of an Infobip user. `SmsVerifyInfobip.configure(SMS_VERIFY_INFOBIP_CONFIG)` reads
 * `SMS_VERIFY_INFOBIP_*`, `.configure({ baseUrl, apiKey, applicationId, messageId })` takes the
 * options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * The 2FA application and its message templates are made beforehand, in Infobip's portal or with
 * its API; the connection takes their ids. A verification's id is Infobip's `pinId`. A check
 * answers `verified` (`approved`) or a `pinError`: `WRONG_PIN` is `pending` while a try is left,
 * `TTL_EXPIRED` `expired`, `NO_MORE_PIN_ATTEMPTS` `failed`; a PIN Infobip does not know is
 * `SmsVerifyNotFoundError`. The language of a message is its template's, so a `locale` is
 * refused. Opening makes no call.
 */
export class SmsVerifyInfobip extends SmsVerifyBase<
  HttpClient,
  SmsVerifyInfobipOptions,
  SmsVerifyInfobipConfig
> {
  /** The setup of an Infobip verification connection; `main` without a name. */
  static create(name?: string): SmsVerifyInfobipSetup {
    return new SmsVerifyInfobipSetup(
      name,
      (settings, n, _library, hooks) => new SmsVerifyInfobip(n, settings, hooks),
      SmsVerifyInfobipConfig,
    );
  }

  /** @internal */
  protected constructor(
    name: string,
    settings: SmsVerifySettings<SmsVerifyInfobipOptions, SmsVerifyInfobipConfig>,
    hooks: HookSet<SmsVerifyHook> | undefined,
  ) {
    super('infobip', name, settings, undefined, hooks);
  }

  /**
   * The channels of the 2FA API: `sms` and `voice`, and `email` when the connection has an e-mail
   * message template (`emailMessageId`).
   */
  override get channels(): readonly SmsVerifyChannel[] {
    return this.resolved().emailMessageId ? ['sms', 'voice', 'email'] : ['sms', 'voice'];
  }

  /** The address the driver calls, for the transport policy of `@leyyo/core`. */
  protected override transportOf(options: SmsVerifyInfobipOptions): readonly SmsVerifyTransport[] {
    return [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.infobip.verify-missing-base-url`,
   * `leyyo.sms.infobip.verify-two-credentials`, `leyyo.sms.infobip.verify-missing-credentials`,
   * `leyyo.sms.infobip.verify-missing-template`.
   */
  protected open(): Promise<HttpClient> {
    const { baseUrl, apiKey, username, password, callTimeoutMs } = this.resolved();
    this._checkOptions();
    const timeoutMs = callTimeoutMs ?? SMS_VERIFY_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'infobip-verify',
        baseUrl,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        ...(apiKey
          ? { signer: () => ({ authorization: `App ${apiKey}` }) }
          : { basicAuth: { user: username ?? '', password: password ?? '' } }),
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
   * Sends a PIN through the path of the channel and answers its `pinId`.
   * @throws {SmsVerifyInvalidError} for a `locale` (`field: 'locale'`); {SmsVerifyRejectedError}
   * when Infobip made the PIN but sent no SMS (`MESSAGE_NOT_SENT`); {SmsVerifyProviderError} for
   * an answer without a `pinId`.
   */
  protected async start(
    native: HttpClient,
    wire: WireVerify,
    signal: AbortSignal,
  ): Promise<SmsVerifyStarted> {
    if (wire.locale !== undefined) {
      // The language is the template's (its text, its text-to-speech `language`).
      throw this.refuse('locale');
    }
    const { shouldLookUp } = this.resolved();
    const { body } = await native.post<InfobipStarted | undefined>(
      PATHS[wire.channel],
      this._requestOf(wire),
      {
        signal,
        retry: false,
        // `ncNeeded` is a parameter of the SMS path only.
        ...(wire.channel === 'sms' && shouldLookUp !== undefined
          ? { query: { ncNeeded: String(shouldLookUp) } }
          : {}),
      },
    );
    if (body?.smsStatus === NOT_SENT) {
      throw new SmsVerifyRejectedError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason: body.ncStatus === NOT_REACHABLE ? NOT_REACHABLE : NOT_SENT,
        $sensitive: { body },
      });
    }
    const id = body?.pinId;
    if (typeof id !== 'string' || id === '') {
      throw new SmsVerifyProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    return { verificationId: id };
  }

  /**
   * Verifies a PIN. Infobip answers `200` for a wrong one too, with `verified: false` and a
   * `pinError`.
   * @throws {SmsVerifyInvalidError} for an id that is no segment of a path (`.`, `..`);
   * {SmsVerifyProviderError} for an answer without `verified`.
   */
  protected async check(
    native: HttpClient,
    check: SmsVerifyCheck,
    signal: AbortSignal,
  ): Promise<SmsVerifyStatus> {
    if (check.verificationId === '.' || check.verificationId === '..') {
      throw this.refuse('verification-id', 'check');
    }
    const { body } = await native.post<InfobipVerified | undefined>(
      `2fa/2/pin/${encodeURIComponent(check.verificationId)}/verify`,
      { pin: check.code },
      { signal, retry: false },
    );
    if (body?.verified === true) {
      return 'approved';
    }
    if (body?.verified !== false) {
      throw new SmsVerifyProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'check',
        $sensitive: { body },
      });
    }
    const status =
      (typeof body.pinError === 'string' ? PIN_ERRORS[body.pinError] : undefined) ?? 'failed';
    // A wrong PIN that used the last try up cannot be tried again.
    return status === 'pending' && body.attemptsRemaining === 0 ? 'failed' : status;
  }

  protected errorClassOf(e: unknown): SmsVerifyErrorClass | undefined {
    // The signal of the call ran out, or the client's own limit.
    if (e instanceof HttpClientTimeoutError || e instanceof HttpClientCanceledError) {
      return SmsVerifyTimeoutError;
    }
    if (e instanceof HttpClientNetworkError) {
      return SmsVerifyUnavailableError;
    }
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const code = this._codeOf(e);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** Infobip's code of an error answer: its `messageId` (`TOO_MANY_REQUESTS`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e) : undefined;
  }

  /**
   * Checks the address, the credentials and the ids of the options.
   * @throws {DeveloperError} see `open`.
   */
  private _checkOptions(): void {
    const { baseUrl, apiKey, username, password, applicationId, messageId } = this.resolved();
    if (!baseUrl) {
      throw new DeveloperError(
        'leyyo.sms.infobip.verify-missing-base-url',
        'An Infobip verification connection needs the base URL of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Every Infobip account has its own base URL (https://xxxxx.api.infobip.com), shown on the home page of the web interface and in the API docs when signed in.',
          fix: 'Give SMS_VERIFY_INFOBIP_BASE_URL=https://xxxxx.api.infobip.com.',
        },
      );
    }
    if (apiKey && (Boolean(username) || Boolean(password))) {
      throw new DeveloperError(
        'leyyo.sms.infobip.verify-two-credentials',
        'An Infobip verification connection takes an API key or a username and password, not both',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The API key goes as Authorization: App <key>, the user as Basic; one request carries one Authorization header, so the driver would have to guess which one is meant.',
          fix: 'Keep SMS_VERIFY_INFOBIP_API_KEY and unset SMS_VERIFY_INFOBIP_USERNAME and SMS_VERIFY_INFOBIP_PASSWORD, or the other way round.',
        },
      );
    }
    if (!apiKey && (!username || !password)) {
      throw new DeveloperError(
        'leyyo.sms.infobip.verify-missing-credentials',
        'An Infobip verification connection needs an API key, or the username and the password of an Infobip user',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The driver authenticates with an API key of the account (App scheme) or with Basic of an Infobip user.',
          fix: 'Give SMS_VERIFY_INFOBIP_API_KEY (an API key with the 2fa:pin:send scope), or SMS_VERIFY_INFOBIP_USERNAME and SMS_VERIFY_INFOBIP_PASSWORD.',
        },
      );
    }
    if (!applicationId || !messageId) {
      throw new DeveloperError(
        'leyyo.sms.infobip.verify-missing-template',
        'An Infobip verification connection needs the ids of its 2FA application and message template',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Infobip sends a PIN with a message template of a 2FA application; both are made beforehand in the portal or with the 2FA API, and the driver creates neither.',
          fix: 'Give SMS_VERIFY_INFOBIP_APPLICATION_ID and SMS_VERIFY_INFOBIP_MESSAGE_ID of the application and the template.',
        },
      );
    }
  }

  /**
   * The body of a PIN request: the application, the template of the channel, the owner (a number
   * without `+`, or the address) and the sender when the options give one.
   */
  private _requestOf(wire: WireVerify): Readonly<Record<string, string>> {
    const { applicationId, messageId, voiceMessageId, emailMessageId, from, emailFrom } =
      this.resolved();
    if (wire.channel === 'email') {
      return {
        applicationId,
        messageId: emailMessageId ?? '',
        to: wire.to,
        ...(emailFrom ? { from: emailFrom } : {}),
      };
    }
    const to = wire.to.slice(1);
    if (wire.channel === 'voice') {
      // A call is read from its own template when the connection has one.
      const voiceId =
        voiceMessageId === undefined || voiceMessageId === '' ? messageId : voiceMessageId;
      return { applicationId, messageId: voiceId, to };
    }
    return { applicationId, messageId, to, ...(from ? { from } : {}) };
  }

  /**
   * The `messageId` of an error answer (`{ requestError: { serviceException: { messageId } } }`);
   * `undefined` for another body.
   */
  private _codeOf(e: BaseError): string | undefined {
    const given: unknown = e.sensitive['body'];
    let body: unknown = given;
    if (typeof given === 'string') {
      try {
        body = JSON.parse(given);
      } catch {
        return undefined;
      }
    }
    if (typeof body !== 'object' || body === null || !('requestError' in body)) {
      return undefined;
    }
    const request = body.requestError;
    if (typeof request !== 'object' || request === null || !('serviceException' in request)) {
      return undefined;
    }
    const service = request.serviceException;
    if (typeof service !== 'object' || service === null || !('messageId' in service)) {
      return undefined;
    }
    const { messageId } = service;
    return typeof messageId === 'string' && /^[A-Z0-9_]{1,60}$/.test(messageId)
      ? messageId
      : undefined;
  }
}
