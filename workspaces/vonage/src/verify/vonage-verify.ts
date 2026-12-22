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
  SMS_VERIFY_VONAGE_BASE_URL,
  SmsVerifyVonageConfig,
  type SmsVerifyVonageOptions,
} from '../config/vonage-verify.config.ts';

/** The setup of `SmsVerifyVonage`: `.configure(...)`, `.attach()`. */
export class SmsVerifyVonageSetup extends SmsVerifySetup<
  SmsVerifyVonage,
  SmsVerifyVonageOptions,
  SmsVerifyVonageConfig
> {}

/** The answer of `POST /v2/verify`: `202` with the id of the request. */
interface VonageStarted {
  readonly request_id?: unknown;
}

/** The characters a `brand` never holds (the API answers `422` for them). */
const BRAND = /^[^/{}:$]*$/;
/** The longest `brand`. */
const MAX_BRAND = 18;
/** The range of `code_length`. */
const MIN_CODE_LENGTH = 4;
const MAX_CODE_LENGTH = 10;
/** The range of `channel_timeout`, in milliseconds: 15 seconds to 15 minutes. */
const MIN_CHANNEL_TIMEOUT_MS = 15_000;
const MAX_CHANNEL_TIMEOUT_MS = 900_000;

/** The status of a check whose code does not match: it may be tried again. */
const STATUS_WRONG_CODE = 400;
/** The status of a check after too many wrong codes: the workflow is over. */
const STATUS_USED_UP = 410;

/**
 * The error classes of Vonage's error codes: the fragment of the `type` address of a problem
 * answer (`https://developer.vonage.com/en/api-errors/verify-v2#concurrent`).
 */
const CODES: Readonly<Partial<Record<string, SmsVerifyErrorClass>>> = {
  unauthorized: SmsVerifyAuthenticationError, // the credentials were refused
  'low-balance': SmsVerifyQuotaError, // the balance of the account is too low
  throttled: SmsVerifyQuotaError, // the rate limit
  concurrent: SmsVerifyQuotaError, // a verification of the number is still running
  'request-not-found': SmsVerifyNotFoundError, // no such request
  'not-found': SmsVerifyNotFoundError, // no such request, or it was verified already
  'invalid-params': SmsVerifyRejectedError, // a parameter has an invalid value
  'no-code': SmsVerifyRejectedError, // the step of the workflow takes no code
  'internal-error': SmsVerifyProviderError, // Vonage failed
};

/** The error classes of the statuses the base maps otherwise. */
const STATUSES: Readonly<Partial<Record<number, SmsVerifyErrorClass>>> = {
  402: SmsVerifyQuotaError, // payment required: a low balance
};

/**
 * Vonage Verify over its Verify API v2 (`POST https://api.nexmo.com/v2/verify`,
 * `POST /v2/verify/{request_id}`), through `HttpClient` of `@leyyo/http`, without the SDK: JSON
 * bodies, Basic authentication of the API key and secret.
 * `SmsVerifyVonage.configure(SMS_VERIFY_VONAGE_CONFIG)` reads `SMS_VERIFY_VONAGE_*`,
 * `.configure({ apiKey, apiSecret, brand })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * A verification is a workflow of one step: the channel of the request (`sms`, `voice` or
 * `email`). Its id is Vonage's `request_id`. A check answers `200` for the right code
 * (`approved`), `400` for a wrong one (`pending`) and `410` once too many wrong ones ended the
 * workflow (`failed`); a request Vonage does not know, or one verified already, is
 * `SmsVerifyNotFoundError`. Opening makes no call.
 */
export class SmsVerifyVonage extends SmsVerifyBase<
  HttpClient,
  SmsVerifyVonageOptions,
  SmsVerifyVonageConfig
> {
  /** The setup of a Vonage verification connection; `main` without a name. */
  static create(name?: string): SmsVerifyVonageSetup {
    return new SmsVerifyVonageSetup(
      name,
      (settings, n, _library, hooks) => new SmsVerifyVonage(n, settings, hooks),
      SmsVerifyVonageConfig,
    );
  }

  /** @internal */
  protected constructor(
    name: string,
    settings: SmsVerifySettings<SmsVerifyVonageOptions, SmsVerifyVonageConfig>,
    hooks: HookSet<SmsVerifyHook> | undefined,
  ) {
    super('vonage', name, settings, undefined, hooks);
  }

  /** The channels of a Verify v2 workflow the driver sends a code through. */
  override get channels(): readonly SmsVerifyChannel[] {
    return ['sms', 'voice', 'email'];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core`: an address given in
   * the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsVerifyVonageOptions): readonly SmsVerifyTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.vonage.verify-missing-credentials`,
   * `leyyo.sms.vonage.verify-invalid-brand`, `leyyo.sms.vonage.verify-invalid-code-length`,
   * `leyyo.sms.vonage.verify-invalid-channel-timeout`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, apiSecret, baseUrl, callTimeoutMs } = this.resolved();
    this._checkOptions();
    const timeoutMs = callTimeoutMs ?? SMS_VERIFY_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'vonage-verify',
        baseUrl: baseUrl ?? SMS_VERIFY_VONAGE_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user: apiKey, password: apiSecret },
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
   * Starts a workflow of one step and answers its `request_id`.
   * @throws {SmsVerifyProviderError} for an answer without a `request_id`.
   */
  protected async start(
    native: HttpClient,
    wire: WireVerify,
    signal: AbortSignal,
  ): Promise<SmsVerifyStarted> {
    const { body } = await native.post<VonageStarted | undefined>(
      'v2/verify',
      this._requestOf(wire),
      { signal, retry: false },
    );
    const id = body?.request_id;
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
   * Checks a code: `200` is the right code; `400` (the code does not match) and `410` (too many
   * wrong codes, the workflow is over) are answers, not errors. Vonage has no answer of its own
   * for a code that ran out of time: such a request is no longer found (`404`).
   * @throws {SmsVerifyInvalidError} for an id that is no segment of a path (`.`, `..`).
   */
  protected async check(
    native: HttpClient,
    check: SmsVerifyCheck,
    signal: AbortSignal,
  ): Promise<SmsVerifyStatus> {
    if (check.verificationId === '.' || check.verificationId === '..') {
      // No segment of a path: the client would refuse it with a 400 of its own.
      throw this.refuse('verification-id', 'check');
    }
    try {
      await native.post(
        `v2/verify/${encodeURIComponent(check.verificationId)}`,
        { code: check.code },
        { signal, retry: false },
      );
    } catch (e) {
      const status = e instanceof BaseError ? e.params['status'] : undefined;
      if (status === STATUS_WRONG_CODE) {
        return 'pending';
      }
      if (status === STATUS_USED_UP) {
        return 'failed';
      }
      throw e;
    }
    return 'approved';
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
    return typeof status === 'number'
      ? (STATUSES[status] ?? this.classOfStatus(status))
      : undefined;
  }

  /** Vonage's code of an error answer: the fragment of its `type` (`concurrent`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e) : undefined;
  }

  /**
   * Checks the credentials, the brand, the code length and the channel timeout of the options.
   * @throws {DeveloperError} see `open`.
   */
  private _checkOptions(): void {
    const { apiKey, apiSecret, brand, codeLength, channelTimeoutMs } = this.resolved();
    if (!apiKey || !apiSecret) {
      throw new DeveloperError(
        'leyyo.sms.vonage.verify-missing-credentials',
        'A Vonage verification connection needs the API key and the API secret',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The Verify API takes Basic authentication of the API key and secret of the account for its synchronous calls.',
          fix: 'Give SMS_VERIFY_VONAGE_API_KEY and SMS_VERIFY_VONAGE_API_SECRET of the Vonage dashboard.',
        },
      );
    }
    if (!brand || brand.length > MAX_BRAND || !BRAND.test(brand)) {
      throw new DeveloperError(
        'leyyo.sms.vonage.verify-invalid-brand',
        'The brand of a Vonage verification connection is 1 to 18 characters without / { } : $',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The Verify API requires a brand, writes it into the message and answers 422 for a longer one or one with / { } : $.',
          fix: 'Give SMS_VERIFY_VONAGE_BRAND: the name the receiver knows the sender by, up to 18 characters.',
        },
      );
    }
    if (
      codeLength !== undefined &&
      (!Number.isInteger(codeLength) ||
        codeLength < MIN_CODE_LENGTH ||
        codeLength > MAX_CODE_LENGTH)
    ) {
      throw new DeveloperError(
        'leyyo.sms.vonage.verify-invalid-code-length',
        'The code length of a Vonage verification connection is 4 to 10',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'code_length of the Verify API is a whole number from 4 to 10; 4 when missing.',
          fix: 'Give SMS_VERIFY_VONAGE_CODE_LENGTH from 4 to 10, or leave it out.',
        },
      );
    }
    if (
      channelTimeoutMs !== undefined &&
      (channelTimeoutMs < MIN_CHANNEL_TIMEOUT_MS || channelTimeoutMs > MAX_CHANNEL_TIMEOUT_MS)
    ) {
      throw new DeveloperError(
        'leyyo.sms.vonage.verify-invalid-channel-timeout',
        'The channel timeout of a Vonage verification connection is 15 seconds to 15 minutes',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'channel_timeout of the Verify API is 15 to 900 seconds; 180 when missing.',
          fix: 'Give SMS_VERIFY_VONAGE_CHANNEL_TIMEOUT_MS from 15000 to 900000, or leave it out.',
        },
      );
    }
  }

  /**
   * The body of `POST /v2/verify`: the brand, a workflow of the one step of the channel, and the
   * optional fields that have a value. A number goes without `+`, the locale in lower case
   * (`en-gb`).
   */
  private _requestOf(wire: WireVerify): Readonly<Record<string, unknown>> {
    const { brand, codeLength, channelTimeoutMs, templateId } = this.resolved();
    return {
      brand,
      workflow: [this._stepOf(wire)],
      ...(wire.locale === undefined ? {} : { locale: wire.locale.toLowerCase() }),
      ...(codeLength === undefined ? {} : { code_length: codeLength }),
      ...(channelTimeoutMs === undefined
        ? {}
        : { channel_timeout: Math.round(channelTimeoutMs / 1000) }),
      // A custom template works for the SMS channel only.
      ...(templateId && wire.channel === 'sms' ? { template_id: templateId } : {}),
    };
  }

  /** The step of the workflow for the channel of a request. */
  private _stepOf(wire: WireVerify): Readonly<Record<string, string>> {
    const { from, emailFrom, entityId, contentId } = this.resolved();
    if (wire.channel === 'email') {
      return { channel: 'email', to: wire.to, ...(emailFrom ? { from: emailFrom } : {}) };
    }
    const to = wire.to.slice(1);
    if (wire.channel === 'voice') {
      return { channel: 'voice', to };
    }
    return {
      channel: 'sms',
      to,
      ...(from ? { from: from.startsWith('+') ? from.slice(1) : from } : {}),
      ...(entityId ? { entity_id: entityId } : {}),
      ...(contentId ? { content_id: contentId } : {}),
    };
  }

  /**
   * The code of a problem answer (`{ type, title, detail, instance }`): what follows `#` in its
   * `type`; `undefined` for an answer without one.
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
    if (typeof body !== 'object' || body === null || !('type' in body)) {
      return undefined;
    }
    const { type } = body;
    if (typeof type !== 'string') {
      return undefined;
    }
    const at = type.lastIndexOf('#');
    const code = at < 0 ? '' : type.slice(at + 1);
    return /^[a-z0-9-]{1,60}$/.test(code) ? code : undefined;
  }
}
