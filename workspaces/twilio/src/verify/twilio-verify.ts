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
  SMS_VERIFY_TWILIO_BASE_URL,
  SmsVerifyTwilioConfig,
  type SmsVerifyTwilioOptions,
} from '../config/twilio-verify.config.ts';

/** The setup of `SmsVerifyTwilio`: `.configure(...)`, `.attach()`. */
export class SmsVerifyTwilioSetup extends SmsVerifySetup<
  SmsVerifyTwilio,
  SmsVerifyTwilioOptions,
  SmsVerifyTwilioConfig
> {}

/** The answer of the Verifications and VerificationCheck calls, and the body of Twilio's errors. */
interface TwilioVerifyAnswer {
  readonly sid?: unknown;
  readonly status?: unknown;
  readonly code?: unknown;
}

/** The SIDs of Twilio: two letters and 32 hex digits. The Service SID is a part of the URL. */
const SERVICE_SID = /^VA[0-9a-fA-F]{32}$/;
const VERIFICATION_SID = /^VE[0-9a-fA-F]{32}$/;

/** `Channel` of the Verifications call; Twilio takes `call` for a voice call, never `voice`. */
const CHANNELS: Readonly<Record<SmsVerifyChannel, string>> = {
  sms: 'sms',
  voice: 'call',
  email: 'email',
};

/**
 * The `status` of a VerificationCheck answer. `deleted` is not here: Twilio forgot the
 * verification, which is `SmsVerifyNotFoundError`.
 */
const STATUSES: Readonly<Partial<Record<string, SmsVerifyStatus>>> = {
  pending: 'pending',
  approved: 'approved',
  expired: 'expired',
  canceled: 'failed',
  max_attempts_reached: 'failed',
  failed: 'failed',
};

/** Twilio's code for a check after the five checks of a verification were used (HTTP 429). */
const MAX_CHECKS = 60202;

/** Twilio's error codes (`code` of its answer) that say more than the status. */
const CODES: Readonly<Partial<Record<number, SmsVerifyErrorClass>>> = {
  20003: SmsVerifyAuthenticationError, // authentication failed
  20005: SmsVerifyAuthenticationError, // the account is not active
  20429: SmsVerifyQuotaError, // too many requests
  60202: SmsVerifyQuotaError, // max check attempts reached (a check answers `failed` instead)
  60203: SmsVerifyQuotaError, // max send attempts reached
  60204: SmsVerifyRejectedError, // the Service does not support the feature (403)
  60205: SmsVerifyRejectedError, // SMS to a landline number (403)
  60212: SmsVerifyQuotaError, // too many concurrent requests for the phone number
  60238: SmsVerifyRejectedError, // the verification was blocked by Twilio
  60245: SmsVerifyQuotaError, // the messaging limits were exceeded
  60410: SmsVerifyRejectedError, // blocked by Fraud Guard
  60413: SmsVerifyRejectedError, // blocked by the device risk evaluation (403)
};

/**
 * Twilio Verify over its API v2 (`POST /v2/Services/{ServiceSid}/Verifications` and
 * `.../VerificationCheck`), through `HttpClient` of `@leyyo/http`, without the SDK: a form body,
 * Basic authentication of an API key or of the account.
 * `SmsVerifyTwilio.configure(SMS_VERIFY_TWILIO_CONFIG)` reads `SMS_VERIFY_TWILIO_*`,
 * `.configure({ serviceSid, apiKeySid, apiKeySecret })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * Twilio makes the code, sends it by SMS, a call (`voice`) or e-mail, keeps it for 10 minutes and
 * checks it; the id of a verification is its SID (`VE...`). A wrong code answers `pending`; once
 * a verification is approved, expired or out of checks Twilio forgets it and a check is
 * `SmsVerifyNotFoundError`. Opening makes no call.
 */
export class SmsVerifyTwilio extends SmsVerifyBase<
  HttpClient,
  SmsVerifyTwilioOptions,
  SmsVerifyTwilioConfig
> {
  /** The setup of a Twilio Verify connection; `main` without a name. */
  static create(name?: string): SmsVerifyTwilioSetup {
    return new SmsVerifyTwilioSetup(
      name,
      (settings, n, _library, hooks) => new SmsVerifyTwilio(n, settings, hooks),
      SmsVerifyTwilioConfig,
    );
  }

  /** @internal */
  protected constructor(
    name: string,
    settings: SmsVerifySettings<SmsVerifyTwilioOptions, SmsVerifyTwilioConfig>,
    hooks: HookSet<SmsVerifyHook> | undefined,
  ) {
    super('twilio', name, settings, undefined, hooks);
  }

  /** The channels of Twilio Verify the area knows: `sms`, `voice` (Twilio's `call`), `email`. */
  override get channels(): readonly SmsVerifyChannel[] {
    return ['sms', 'voice', 'email'];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsVerifyTwilioOptions): readonly SmsVerifyTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.twilio.verify-invalid-service`,
   * `leyyo.sms.twilio.verify-missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { serviceSid, accountSid, authToken, apiKeySid, apiKeySecret, baseUrl, callTimeoutMs } =
      this.resolved();
    if (!SERVICE_SID.test(serviceSid)) {
      throw new DeveloperError(
        'leyyo.sms.twilio.verify-invalid-service',
        'The service of a Twilio Verify connection is a Verify Service SID',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The Service SID (VA and 32 hex digits) is a part of the address of every call.',
          fix: 'Give the SID of the Verify Service of the Twilio console: SMS_VERIFY_TWILIO_SERVICE_SID=VA...',
        },
      );
    }
    const user = apiKeySid ?? accountSid;
    const password = apiKeySid === undefined ? authToken : apiKeySecret;
    if (user === undefined || user === '' || password === undefined || password === '') {
      throw new DeveloperError(
        'leyyo.sms.twilio.verify-missing-credentials',
        'A Twilio Verify connection needs an API key with its secret, or the account with its Auth Token',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Twilio takes Basic authentication of an API key (its SID and secret) or of the account (its SID and Auth Token).',
          fix: 'Give SMS_VERIFY_TWILIO_API_KEY_SID with SMS_VERIFY_TWILIO_API_KEY_SECRET, or SMS_VERIFY_TWILIO_ACCOUNT_SID with SMS_VERIFY_TWILIO_AUTH_TOKEN.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_VERIFY_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'twilio-verify',
        baseUrl: baseUrl ?? SMS_VERIFY_TWILIO_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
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

  /** Reads the Verify Service (`GET /v2/Services/{ServiceSid}`): the key and the service answer. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await native.get(this._path(), { signal, retry: false });
  }

  /**
   * `POST .../Verifications` with `To`, `Channel` and `Locale`; the `sid` of the answer is the
   * id. A 404 here is the Service of the address, never a verification:
   * `SmsVerifyAuthenticationError`.
   */
  protected async start(
    native: HttpClient,
    wire: WireVerify,
    signal: AbortSignal,
  ): Promise<SmsVerifyStarted> {
    const form = new URLSearchParams({ To: wire.to, Channel: CHANNELS[wire.channel] });
    if (wire.locale !== undefined) {
      form.append('Locale', wire.locale);
    }
    try {
      const body = await this._post(native, 'Verifications', form, signal);
      // The base refuses an answer without an id.
      return { verificationId: typeof body?.sid === 'string' ? body.sid : '' };
    } catch (e) {
      if (this._statusOf(e) === 404) {
        const reason = this.errorReasonOf(e);
        throw SmsVerifyAuthenticationError.from(e, {
          connection: this.name,
          driver: this.tech,
          op: 'send',
          ...(reason === undefined ? {} : { reason }),
        });
      }
      throw e;
    }
  }

  /**
   * `POST .../VerificationCheck` with `VerificationSid` and `Code`. The `status` of the answer is
   * mapped (`canceled`, `max_attempts_reached` and `failed` are `failed`); a check Twilio answers
   * with 60202 (the five checks are used up) is `failed`; an id that is no Verification SID, the
   * status `deleted` and a 404 are `SmsVerifyNotFoundError`.
   * @throws {SmsVerifyNotFoundError}; {SmsVerifyProviderError} for a status Twilio does not list.
   */
  protected async check(
    native: HttpClient,
    check: SmsVerifyCheck,
    signal: AbortSignal,
  ): Promise<SmsVerifyStatus> {
    const params = { connection: this.name, driver: this.tech, op: 'check' };
    if (!VERIFICATION_SID.test(check.verificationId)) {
      // No verification of Twilio has such an id; the call is saved.
      throw new SmsVerifyNotFoundError(params);
    }
    const form = new URLSearchParams({ VerificationSid: check.verificationId, Code: check.code });
    let body: TwilioVerifyAnswer | undefined;
    try {
      body = await this._post(native, 'VerificationCheck', form, signal);
    } catch (e) {
      if (this._codeOf(e) === MAX_CHECKS) {
        return 'failed';
      }
      throw e;
    }
    if (body?.status === 'deleted') {
      throw new SmsVerifyNotFoundError(params);
    }
    const status = typeof body?.status === 'string' ? STATUSES[body.status] : undefined;
    if (status === undefined) {
      throw new SmsVerifyProviderError(params);
    }
    return status;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    const code = this._codeOf(e);
    return code === undefined ? undefined : String(code);
  }

  protected errorClassOf(e: unknown): SmsVerifyErrorClass | undefined {
    // The signal of the call ran out, or the client's own limit.
    if (e instanceof HttpClientTimeoutError || e instanceof HttpClientCanceledError) {
      return SmsVerifyTimeoutError;
    }
    if (e instanceof HttpClientNetworkError) {
      return SmsVerifyUnavailableError;
    }
    const code = this._codeOf(e);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = this._statusOf(e);
    return status === undefined ? undefined : this.classOfStatus(status);
  }

  /** The path of the Service, or of a resource below it. */
  private _path(resource?: string): string {
    const service = `v2/Services/${this.resolved().serviceSid}`;
    return resource === undefined ? service : `${service}/${resource}`;
  }

  /** Posts a form to a resource of the Service; no retry (a second code, a used-up check). */
  private async _post(
    native: HttpClient,
    resource: string,
    form: URLSearchParams,
    signal: AbortSignal,
  ): Promise<TwilioVerifyAnswer | undefined> {
    const { body } = await native.post<TwilioVerifyAnswer | undefined>(
      this._path(resource),
      form.toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal,
        retry: false,
      },
    );
    return body;
  }

  /** The `code` of Twilio's error answer, kept by `HttpClient` under `$sensitive`. */
  private _codeOf(e: unknown): number | undefined {
    const answer = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const code =
      typeof answer === 'object' && answer !== null && 'code' in answer ? answer.code : undefined;
    return typeof code === 'number' ? code : undefined;
  }

  /** The HTTP status of an error of `HttpClient`. */
  private _statusOf(e: unknown): number | undefined {
    const status = e instanceof BaseError ? e.params['status'] : undefined;
    return typeof status === 'number' ? status : undefined;
  }
}
