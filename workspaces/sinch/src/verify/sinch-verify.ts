import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_VERIFY_CALL_TIMEOUT_MS,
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
  type RequestSigner,
} from '@leyyo/http';
import {
  SMS_VERIFY_SINCH_BASE_URL,
  SmsVerifySinchConfig,
  type SmsVerifySinchOptions,
} from '../config/sinch-verify.config.ts';
import { sinchApplicationSignature } from './sinch-application-signature.ts';

/** The setup of `SmsVerifySinch`: `.configure(...)`, `.attach()`. */
export class SmsVerifySinchSetup extends SmsVerifySetup<
  SmsVerifySinch,
  SmsVerifySinchOptions,
  SmsVerifySinchConfig
> {}

/** The answer of the start, report and status calls, and the body of Sinch's errors. */
interface SinchVerifyAnswer {
  readonly id?: unknown;
  readonly status?: unknown;
  readonly reason?: unknown;
  readonly errorCode?: unknown;
}

/** The path of the verifications, also what a signature signs. */
const PATH = '/verification/v1/verifications';

/** The content type of every request, as Sinch's signed examples send it. */
const CONTENT_TYPE = 'application/json; charset=UTF-8';

/** The ways a connection may authenticate (`auth`). */
const AUTHS: readonly string[] = ['signed', 'basic'];

/** The longest `emailOptions.templateName`. */
const MAX_TEMPLATE = 51;

/** `method` of the start call per channel; Sinch calls a voice call `callout`. */
const METHODS: Readonly<Record<SmsVerifyChannel, string>> = {
  sms: 'sms',
  voice: 'callout',
  email: 'email',
};

/** An id of the driver: the method a report needs, then Sinch's id of the verification. */
const ID = /^(sms|callout|email):(.+)$/;

/**
 * The `status` of a report or a status answer that says where the verification stands, whatever
 * its `reason`. `SUCCESSFUL` and `FAIL` are not here: they depend on the call and the reason.
 */
const ENDED: Readonly<Partial<Record<string, SmsVerifyStatus>>> = {
  DENIED: 'failed',
  ABORTED: 'failed',
  ERROR: 'failed',
};

/** The `reason` of a verification that ran out of time. */
const EXPIRED = 'Expired';

/** The `reason` of a report whose code was wrong. */
const INVALID_CODE = 'Invalid code';

/** Sinch's code for a report it cannot take: "Invalid identity or code" (HTTP 400). */
const INVALID_REPORT = 40003;

/** Sinch's error codes (`errorCode` of its answer) that say more than the status. */
const CODES: Readonly<Partial<Record<number, SmsVerifyErrorClass>>> = {
  40200: SmsVerifyQuotaError, // not enough credit
  40300: SmsVerifyRejectedError, // the destination is blacklisted or not offered (403)
  40303: SmsVerifyRejectedError, // denied by a callback or by the anti-fraud rules (403)
  50301: SmsVerifyProviderError, // Sinch's own configuration of the account is wrong (503)
};

/**
 * Sinch Verification over its REST API (`POST /verification/v1/verifications` and
 * `PUT /verification/v1/verifications/id/{id}`), through `HttpClient` of `@leyyo/http`, without
 * the SDK: a JSON body, every request signed with the application's secret (HMAC-SHA256, an
 * application signed request) or, with `auth: 'basic'`, Basic authentication.
 * `SmsVerifySinch.configure(SMS_VERIFY_SINCH_CONFIG)` reads `SMS_VERIFY_SINCH_*`,
 * `.configure({ applicationKey, applicationSecret })` takes the options. The application attaches
 * an http-client provider (`@leyyo/http-fetch`).
 *
 * Sinch makes the code, sends it by SMS, reads it in a call (`voice`, Sinch's `callout`) or
 * e-mails it (with `emailTemplate`), keeps it and checks it. The id of a verification is the
 * method and Sinch's id (`sms:1087388`): a report names its method. A wrong code is never an
 * error: the driver reads where the verification stands. Opening makes no call.
 */
export class SmsVerifySinch extends SmsVerifyBase<
  HttpClient,
  SmsVerifySinchOptions,
  SmsVerifySinchConfig
> {
  /** The setup of a Sinch Verification connection; `main` without a name. */
  static create(name?: string): SmsVerifySinchSetup {
    return new SmsVerifySinchSetup(
      name,
      (settings, n, _library, hooks) => new SmsVerifySinch(n, settings, hooks),
      SmsVerifySinchConfig,
    );
  }

  /** @internal */
  protected constructor(
    name: string,
    settings: SmsVerifySettings<SmsVerifySinchOptions, SmsVerifySinchConfig>,
    hooks: HookSet<SmsVerifyHook> | undefined,
  ) {
    super('sinch', name, settings, undefined, hooks);
  }

  /**
   * The channels of the connection: `sms`, `voice` (Sinch's `callout`) and, with an
   * `emailTemplate`, `email`. Sinch's `flashcall`, `seamless` and `whatsapp` are not channels of
   * the area.
   */
  override get channels(): readonly SmsVerifyChannel[] {
    const { emailTemplate } = this.resolved();
    return emailTemplate === undefined || emailTemplate === ''
      ? ['sms', 'voice']
      : ['sms', 'voice', 'email'];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsVerifySinchOptions): readonly SmsVerifyTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.sinch.verify-missing-credentials`,
   * `leyyo.sms.sinch.verify-invalid-auth`, `leyyo.sms.sinch.verify-invalid-secret`,
   * `leyyo.sms.sinch.verify-invalid-email-template`.
   */
  protected open(): Promise<HttpClient> {
    const options = this.resolved();
    const auth = this._authOf(options);
    const { applicationKey, applicationSecret, baseUrl, callTimeoutMs } = options;
    const timeoutMs = callTimeoutMs ?? SMS_VERIFY_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'sinch-verify',
        baseUrl: baseUrl ?? SMS_VERIFY_SINCH_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        ...(auth === 'basic'
          ? { basicAuth: { user: applicationKey, password: applicationSecret } }
          : { signer: this._signerOf(applicationKey, applicationSecret) }),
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
   * `POST /verification/v1/verifications` with the identity and the method. The language goes as
   * `Accept-Language` for an SMS and as `calloutOptions.speech.locale` for a call (a signed
   * request only); the template of an e-mail decides its language. The `id` of the answer, after
   * the method, is the id.
   * @throws {SmsVerifyInvalidError} `locale` for an e-mail, and for a call with Basic
   * authentication; {SmsVerifyProviderError} for a 404, which is the address, never a
   * verification.
   */
  protected async start(
    native: HttpClient,
    wire: WireVerify,
    signal: AbortSignal,
  ): Promise<SmsVerifyStarted> {
    const { auth } = this.resolved();
    const method = METHODS[wire.channel];
    const { locale } = wire;
    const isUnsignedCall = wire.channel === 'voice' && auth === 'basic';
    if (locale !== undefined && (wire.channel === 'email' || isUnsignedCall)) {
      throw this.refuse('locale');
    }
    const body = this._bodyOf(wire, method);
    try {
      const { body: answer } = await native.post<SinchVerifyAnswer | undefined>(
        PATH,
        JSON.stringify(body),
        {
          headers: {
            'Content-Type': CONTENT_TYPE,
            ...(wire.channel === 'sms' && locale !== undefined
              ? { 'Accept-Language': locale }
              : {}),
          },
          signal,
          // A retry would send a second code.
          retry: false,
        },
      );
      const id = this._textOf(answer?.id);
      // The base refuses an answer without an id.
      return { verificationId: id === '' ? '' : `${method}:${id}` };
    } catch (e) {
      if (this._statusOf(e) === 404) {
        const reason = this.errorReasonOf(e);
        throw SmsVerifyProviderError.from(e, {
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
   * `PUT /verification/v1/verifications/id/{id}` with the method and the code. `SUCCESSFUL` is
   * `approved`, `PENDING` `pending`, the reason `Expired` `expired`, `DENIED`, `ABORTED`, `ERROR`
   * and a `FAIL` for another reason than the code `failed`. For a wrong code (`FAIL` with
   * `Invalid code`, or the error 40003) the driver reads the verification
   * (`GET .../id/{id}`): `pending` while Sinch still takes a code. An id that is not of this
   * driver and a 404 are `SmsVerifyNotFoundError`.
   * @throws {SmsVerifyNotFoundError}; {SmsVerifyProviderError} for a status Sinch does not list.
   */
  protected async check(
    native: HttpClient,
    check: SmsVerifyCheck,
    signal: AbortSignal,
  ): Promise<SmsVerifyStatus> {
    const [, method, id] = ID.exec(check.verificationId) ?? [];
    if (method === undefined || id === undefined) {
      // No verification of this driver has such an id; the call is saved.
      throw this._notFound();
    }
    const path = `${PATH}/id/${encodeURIComponent(id)}`;
    let answer: SinchVerifyAnswer | undefined;
    try {
      ({ body: answer } = await native.put<SinchVerifyAnswer | undefined>(
        path,
        JSON.stringify({ method, [method]: { code: check.code } }),
        // A retry would use up a try of the code.
        { headers: { 'Content-Type': CONTENT_TYPE }, signal, retry: false },
      ));
    } catch (e) {
      if (this._codeOf(e) !== INVALID_REPORT) {
        throw e;
      }
      // "Invalid identity or code": a wrong code, or a verification Sinch does not have.
      return this._standing(native, path, signal);
    }
    if (answer?.status === 'SUCCESSFUL') {
      return 'approved';
    }
    if (answer?.status === 'FAIL' && answer.reason === INVALID_CODE) {
      return this._standing(native, path, signal);
    }
    return this._statusOfAnswer(answer);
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

  /** The body of a start call: the identity, the method and the options of its channel. */
  private _bodyOf(wire: WireVerify, method: string): Readonly<Record<string, unknown>> {
    const { emailTemplate, emailFrom } = this.resolved();
    if (wire.channel === 'email') {
      return {
        identity: { type: 'email', endpoint: wire.to },
        method,
        emailOptions: {
          templateName: emailTemplate,
          ...(emailFrom === undefined || emailFrom === '' ? {} : { from: emailFrom }),
        },
      };
    }
    return {
      identity: { type: 'number', endpoint: wire.to },
      method,
      ...(wire.channel === 'voice' && wire.locale !== undefined
        ? { calloutOptions: { speech: { locale: wire.locale } } }
        : {}),
    };
  }

  /**
   * The authentication of the options, checked with the rest of them: `signed` when missing.
   * @throws {DeveloperError} the keys of `open`.
   */
  private _authOf(options: SmsVerifySinchOptions): string {
    const { applicationKey, applicationSecret, emailTemplate } = options;
    const auth = options.auth ?? 'signed';
    // Read as unknown: options given in code may lack what their type requires.
    const given: readonly unknown[] = [applicationKey, applicationSecret];
    if (given.some((i) => typeof i !== 'string' || i === '')) {
      throw new DeveloperError(
        'leyyo.sms.sinch.verify-missing-credentials',
        'A Sinch Verification connection needs the key and the secret of a Verification application',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Sinch authenticates every call of the Verification API with the application key and secret of the dashboard.',
          fix: 'Give SMS_VERIFY_SINCH_APPLICATION_KEY and SMS_VERIFY_SINCH_APPLICATION_SECRET of the Verification application.',
        },
      );
    }
    if (!AUTHS.includes(auth)) {
      throw new DeveloperError(
        'leyyo.sms.sinch.verify-invalid-auth',
        'The authentication of a Sinch Verification connection is signed or basic',
        {
          connection: this.name,
          driver: this.tech,
          auth,
          hint: 'signed is the application signed request Sinch advises for production, basic the Basic authentication it advises for prototyping only.',
          fix: 'Give SMS_VERIFY_SINCH_AUTH=signed or basic, or leave it out for signed.',
        },
      );
    }
    if (auth === 'signed' && !sinchApplicationSignature.isSecret(applicationSecret)) {
      throw new DeveloperError(
        'leyyo.sms.sinch.verify-invalid-secret',
        'The secret of a signed Sinch Verification connection is base64',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'A request is signed with the base64-decoded application secret; the dashboard shows the secret in base64.',
          fix: 'Copy the application secret as the Sinch dashboard shows it into SMS_VERIFY_SINCH_APPLICATION_SECRET.',
        },
      );
    }
    if (emailTemplate !== undefined && emailTemplate.length > MAX_TEMPLATE) {
      throw new DeveloperError(
        'leyyo.sms.sinch.verify-invalid-email-template',
        'The e-mail template of a Sinch Verification connection is a Mailgun template name of at most 51 characters',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Sinch takes the name of a Mailgun template (emailOptions.templateName), 1 to 51 characters.',
          fix: 'Give the name of the template as the Sinch dashboard lists it: SMS_VERIFY_SINCH_EMAIL_TEMPLATE=verification_en-us.',
        },
      );
    }
    return auth;
  }

  /**
   * Where a verification stands after a wrong code, read from Sinch: `pending` while it still
   * takes a code, `expired`, or `failed`. One that was verified before is over for this code:
   * `SmsVerifyNotFoundError`, like one Sinch does not know (404, or 40003 again).
   */
  private async _standing(
    native: HttpClient,
    path: string,
    signal: AbortSignal,
  ): Promise<SmsVerifyStatus> {
    let body: SinchVerifyAnswer | undefined;
    try {
      ({ body } = await native.get<SinchVerifyAnswer | undefined>(path, {
        headers: { 'Content-Type': CONTENT_TYPE },
        signal,
      }));
    } catch (e) {
      if (this._codeOf(e) === INVALID_REPORT) {
        // Sinch answers the same for a verification that was never started.
        throw this._notFound();
      }
      throw e;
    }
    if (body?.status === 'SUCCESSFUL') {
      throw this._notFound();
    }
    return this._statusOfAnswer(body);
  }

  /**
   * The status of an answer that did not approve the code.
   * @throws {SmsVerifyProviderError} for a status Sinch does not list.
   */
  private _statusOfAnswer(answer: SinchVerifyAnswer | undefined): SmsVerifyStatus {
    const status = this._textOf(answer?.status);
    if (status === 'PENDING') {
      return 'pending';
    }
    const ended = status === 'FAIL' ? 'failed' : ENDED[status];
    if (ended === undefined) {
      throw new SmsVerifyProviderError({ connection: this.name, driver: this.tech, op: 'check' });
    }
    return answer?.reason === EXPIRED ? 'expired' : ended;
  }

  /**
   * The signer of the client: `x-timestamp` and the `Authorization` of an application signed
   * request, made again for every try. It signs the path of the API, also behind a proxy.
   */
  private _signerOf(key: string, secret: string): RequestSigner {
    return (request) => {
      const timestamp = new Date().toISOString();
      const { pathname } = new URL(request.url);
      const at = pathname.indexOf(PATH);
      const name = Object.keys(request.headers).find((i) => i.toLowerCase() === 'content-type');
      return {
        'x-timestamp': timestamp,
        Authorization: sinchApplicationSignature.authorizationOf({
          key,
          secret,
          method: request.method,
          path: at < 0 ? pathname : pathname.slice(at),
          contentType: name === undefined ? '' : (request.headers[name] ?? ''),
          body: request.body,
          timestamp,
        }),
      };
    };
  }

  private _notFound(): SmsVerifyNotFoundError {
    return new SmsVerifyNotFoundError({ connection: this.name, driver: this.tech, op: 'check' });
  }

  /** A value of an answer as text: a string, or a number Sinch wrote without quotes. */
  private _textOf(value: unknown): string {
    return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
  }

  /** The `errorCode` of Sinch's error answer, kept by `HttpClient` under `$sensitive`. */
  private _codeOf(e: unknown): number | undefined {
    const answer = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const code =
      typeof answer === 'object' && answer !== null && 'errorCode' in answer
        ? answer.errorCode
        : undefined;
    const value = typeof code === 'string' && /^\d+$/.test(code) ? Number(code) : code;
    return typeof value === 'number' ? value : undefined;
  }

  /** The HTTP status of an error of `HttpClient`. */
  private _statusOf(e: unknown): number | undefined {
    const status = e instanceof BaseError ? e.params['status'] : undefined;
    return typeof status === 'number' ? status : undefined;
  }
}
