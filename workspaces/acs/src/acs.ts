import { randomUUID } from 'node:crypto';
import { DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsSettings,
  type WireSms,
} from '@leyyo/sms';
import { OidcAnswerError, oidcClientCredentials, OidcTokenRefusedError } from '@leyyo/http';
import {
  createCommunicationAccessKeyCredentialPolicy,
  parseConnectionString,
} from '@azure/communication-common';
import {
  createDefaultHttpClient,
  createEmptyPipeline,
  createHttpHeaders,
  createPipelineRequest,
  type HttpClient,
  type Pipeline,
  type PipelinePolicy,
  type PipelineResponse,
} from '@azure/core-rest-pipeline';
import {
  SMS_ACS_API_VERSION,
  SMS_ACS_LOGIN_URL,
  SMS_ACS_MAX_RECIPIENTS,
  SMS_ACS_MAX_TEXT,
  SMS_ACS_SCOPE,
  SmsAcsConfig,
  type SmsAcsOptions,
} from './config/acs.config.ts';

/**
 * The native client: the HTTP pipeline of the Azure SDK with the driver's one policy (the access
 * key's signature, or the Entra ID token), its HTTP client and the endpoint of the resource.
 */
export interface SmsAcsNative {
  /** The pipeline: no retries, no logs; only the authentication of the resource. */
  readonly pipeline: Pipeline;
  /** The HTTP client the pipeline sends through. */
  readonly client: HttpClient;
  /** The endpoint of the resource, without a trailing `/`. */
  readonly endpoint: string;
}

/** The setup of `SmsAcs`: `.configure(...)`, `.attach()`. */
export class SmsAcsSetup extends SmsSetup<SmsAcs, SmsAcsOptions> {}

/** The answer of ACS for one recipient (`SmsSendResponseItem`). */
interface AcsItem {
  readonly to?: unknown;
  readonly messageId?: unknown;
  readonly httpStatusCode?: unknown;
  readonly successful?: unknown;
  readonly errorMessage?: unknown;
}

/** How long the first Entra ID token may take at connect when the options give none. */
const CONNECT_TIMEOUT_MS = 10_000;

/** A tenant: its id (a GUID) or one of its domains; nothing that could leave the path. */
const TENANT = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

/** A field of a validation error of ACS that names the recipients (`SmsRecipients[0].To`). */
const RECIPIENT_FIELD = /^smsRecipients|(^|\.)to$/i;

/** The error codes of ACS (`error.code`, `x-ms-error-code`) that say more than the status. */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  Denied: SmsAuthenticationError,
  Unauthorized: SmsAuthenticationError,
  Forbidden: SmsAuthenticationError,
  TooManyRequests: SmsQuotaError,
  ServiceUnavailable: SmsUnavailableError,
  InternalServerError: SmsProviderError,
};

/**
 * Azure Communication Services SMS over `POST {endpoint}/sms` of its REST API, sent through the
 * HTTP pipeline of the Azure SDK (`@azure/core-rest-pipeline`): the access key signs every request
 * with HMAC-SHA256 in the `Authorization` header (the policy of `@azure/communication-common`),
 * which `HttpClient` of `@leyyo/http` does not let a caller write (`docs/design.md`); with Entra
 * ID, the token of `oidcClientCredentials` of `@leyyo/http` goes in the same header.
 * `SmsAcs.configure(SMS_ACS_CONFIG)` reads `SMS_ACS_*`, `.configure({ connectionString, from })`
 * or `.configure({ endpoint, tenantId, clientId, clientSecret, from })` takes the options.
 *
 * One request carries up to 100 recipients; ACS answers `202` with a result per recipient, so a
 * number ACS refuses is a refused result. The reference (else the first tag) goes as `tag`;
 * templates, scheduling and a validity are refused (the API has none).
 */
export class SmsAcs extends SmsBase<SmsAcsNative, SmsAcsOptions> {
  /** The Entra ID token provider; `undefined` with the access key. */
  private _token: (() => Promise<string>) | undefined;
  /** The version of the SMS API of the requests. */
  private _apiVersion = SMS_ACS_API_VERSION;
  /** The limit of the HTTP client per request; `0` for none. */
  private _callMs = SMS_CALL_TIMEOUT_MS;

  /** The setup of an ACS SMS connection; `main` without a name. */
  static create(name?: string): SmsAcsSetup {
    return new SmsAcsSetup(
      name,
      (settings, n, _library, hooks) => new SmsAcs(n, settings, hooks),
      SmsAcsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsAcsOptions, SmsAcsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('acs', name, settings, undefined, hooks);
  }

  /**
   * Creates the pipeline with the access key's signature, or with the Entra ID token, taking the
   * first token within the connect limit (a wrong tenant, client or secret stops the start).
   * @throws {DeveloperError} `leyyo.sms.acs.missing-credentials`, `leyyo.sms.acs.invalid-tenant`.
   */
  protected async open(): Promise<SmsAcsNative> {
    const options = this.resolved();
    this._apiVersion = options.apiVersion ?? SMS_ACS_API_VERSION;
    this._callMs = options.callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    const pipeline = createEmptyPipeline();
    let endpoint: string;
    if (options.connectionString !== undefined) {
      const parsed = parseConnectionString(options.connectionString);
      endpoint = parsed.endpoint;
      pipeline.addPolicy(createCommunicationAccessKeyCredentialPolicy(parsed.credential));
    } else {
      endpoint = this._entraEndpointOf(options);
      const token = this._tokenOf(options);
      pipeline.addPolicy(this._bearerPolicy(token));
      await this._limited(token(), options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
      this._token = token;
    }
    return { pipeline, client: createDefaultHttpClient(), endpoint: endpoint.replace(/\/+$/, '') };
  }

  protected disconnect(): Promise<void> {
    // The HTTP client of the Azure SDK keeps its agents per process; the next open takes a new token.
    this._token = undefined;
    return Promise.resolve();
  }

  protected override async pingServer(_native: SmsAcsNative, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    // With Entra ID, the kept token or a new one; ACS has no free call every sender may make.
    await this._token?.();
  }

  protected async deliver(
    native: SmsAcsNative,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const request = createPipelineRequest({
      url: `${native.endpoint}/sms?api-version=${encodeURIComponent(this._apiVersion)}`,
      method: 'POST',
      headers: createHttpHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify(this._bodyOf(wire)),
      abortSignal: signal,
      // 0: no limit of the HTTP client; the call's own limit is the base's.
      timeout: this._callMs,
      // Plain HTTP only to this machine (a test server); the credentials never cross a network so.
      allowInsecureConnection: this._isLoopback(native.endpoint),
    });
    const response = await native.pipeline.sendRequest(native.client, request);
    if (response.status >= 300) {
      throw this._errorOf(response);
    }
    return { results: this._resultsOf(wire, response) };
  }

  protected errorClassOf(e: unknown): SmsErrorClass | undefined {
    // Entra ID refused the client (a wrong secret, an unknown tenant or client: AADSTS...).
    if (e instanceof OidcTokenRefusedError) {
      return SmsAuthenticationError;
    }
    if (e instanceof OidcAnswerError) {
      return SmsProviderError;
    }
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    // The signal of the send, or the limit of the HTTP client.
    if ('name' in e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
      return SmsTimeoutError;
    }
    if ('code' in e && (this.isNetworkCode(e.code) || e.code === 'REQUEST_SEND_ERROR')) {
      return SmsUnavailableError;
    }
    return undefined;
  }

  /**
   * What the SMS API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, op: 'send', field });
    };
    if (wire.template !== undefined) {
      refuse('template');
    }
    if (wire.from === undefined) {
      // ACS has no default sender: `from` is required.
      refuse('from');
    }
    if (wire.to.length > SMS_ACS_MAX_RECIPIENTS) {
      refuse('to');
    }
    if (wire.text !== undefined && wire.text.length > SMS_ACS_MAX_TEXT) {
      refuse('text');
    }
    if (wire.sendAt !== undefined) {
      refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      refuse('validity');
    }
  }

  /**
   * The body of `POST /sms`: every recipient with its repeatability id and first-sent time (as the
   * Azure SDK sends them), the text and the options.
   */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { isDeliveryReportEnabled, deliveryReportTimeoutS } = this.resolved();
    const firstSent = new Date().toUTCString();
    const tag = wire.reference ?? wire.tags[0];
    return {
      from: wire.from?.value,
      smsRecipients: wire.to.map((to) => ({
        to,
        repeatabilityRequestId: randomUUID(),
        repeatabilityFirstSent: firstSent,
      })),
      message: wire.text,
      smsSendOptions: {
        enableDeliveryReport: isDeliveryReportEnabled ?? false,
        ...(deliveryReportTimeoutS === undefined
          ? {}
          : { deliveryReportTimeoutInSeconds: deliveryReportTimeoutS }),
        ...(tag === undefined ? {} : { tag }),
      },
    };
  }

  /**
   * The result of every recipient from `value` of the answer, in the order of `to`: a successful
   * one with its `messageId`, a failed one refused with ACS's message (else its status).
   * @throws {SmsProviderError} for an answer without a result for every recipient, or a
   * successful one without an id; the class of the first status when ACS refused every recipient.
   */
  private _resultsOf(wire: WireSms, response: PipelineResponse): SmsRecipientResult[] {
    const byNumber = this._itemsOf(response);
    const fail = (): never => {
      throw new SmsProviderError({ connection: this.name, op: 'send', status: response.status });
    };
    const results = wire.to.map((to): SmsRecipientResult => {
      const item = byNumber.get(to.replace(/^\+/, '')) ?? fail();
      if (item.successful === true) {
        const id = item.messageId;
        return typeof id === 'string' && id !== ''
          ? { to, isAccepted: true, messageId: id }
          : fail();
      }
      const status = typeof item.httpStatusCode === 'number' ? item.httpStatusCode : undefined;
      const message = typeof item.errorMessage === 'string' ? item.errorMessage : undefined;
      return { to, isAccepted: false, reason: message ?? String(status ?? 'refused') };
    });
    if (results.every((r) => !r.isAccepted)) {
      const first = byNumber.get(wire.to[0]?.replace(/^\+/, '') ?? '');
      const status = typeof first?.httpStatusCode === 'number' ? first.httpStatusCode : 400;
      // A refusal of one recipient is about its number; anything else by its status.
      const cls = status === 400 ? SmsInvalidNumberError : this.classOfStatus(status);
      throw new cls({ connection: this.name, op: 'send', status, reason: results[0]?.reason });
    }
    return results;
  }

  /** The results of `value` of an answer by their number, without `+`. */
  private _itemsOf(response: PipelineResponse): Map<string, AcsItem> {
    const body = this._jsonOf(response);
    const value: readonly unknown[] =
      typeof body === 'object' && body !== null && 'value' in body && Array.isArray(body.value)
        ? body.value
        : [];
    const byNumber = new Map<string, AcsItem>();
    for (const item of value) {
      if (
        typeof item === 'object' &&
        item !== null &&
        'to' in item &&
        typeof item.to === 'string'
      ) {
        byNumber.set(item.to.replace(/^\+/, ''), item);
      }
    }
    return byNumber;
  }

  /**
   * The endpoint of the Entra ID mode, with its application checked.
   * @throws {DeveloperError} `leyyo.sms.acs.missing-credentials`, `leyyo.sms.acs.invalid-tenant`.
   */
  private _entraEndpointOf(options: SmsAcsOptions): string {
    const { endpoint, tenantId, clientId, clientSecret } = options;
    if (
      endpoint === undefined ||
      tenantId === undefined ||
      clientId === undefined ||
      clientSecret === undefined
    ) {
      throw new DeveloperError(
        'leyyo.sms.acs.missing-credentials',
        'An ACS SMS connection needs a connection string, or an endpoint with an Entra ID application',
        {
          connection: this.name,
          hint: 'ACS takes the access key of the resource (its connection string) or an Entra ID token of an application with a role on the resource.',
          fix: 'Give SMS_ACS_CONNECTION_STRING, or SMS_ACS_ENDPOINT with SMS_ACS_TENANT_ID, SMS_ACS_CLIENT_ID and SMS_ACS_CLIENT_SECRET.',
        },
      );
    }
    if (!TENANT.test(tenantId)) {
      throw new DeveloperError(
        'leyyo.sms.acs.invalid-tenant',
        'The tenant of an ACS SMS connection is its id or one of its domains',
        {
          connection: this.name,
          hint: 'The tenant is a part of the address of the token endpoint ({loginUrl}{tenantId}/oauth2/v2.0/token).',
          fix: 'Give the directory (tenant) id of the app registration: SMS_ACS_TENANT_ID=00000000-0000-0000-0000-000000000000.',
        },
      );
    }
    return endpoint;
  }

  /** The token provider of the Entra ID application: the client-credentials grant. */
  private _tokenOf(options: SmsAcsOptions): () => Promise<string> {
    const loginUrl = (options.loginUrl ?? SMS_ACS_LOGIN_URL).replace(/\/+$/, '');
    const provider = oidcClientCredentials({
      tokenUrl: `${loginUrl}/${options.tenantId ?? ''}/oauth2/v2.0/token`,
      clientId: options.clientId ?? '',
      clientSecret: options.clientSecret ?? '',
      scope: SMS_ACS_SCOPE,
    });
    return async () => {
      const token = await provider();
      if (token === undefined || token === '') {
        throw new SmsProviderError({ connection: this.name, op: 'token' });
      }
      return token;
    };
  }

  /** The policy that writes the Entra ID token as `Authorization: Bearer ...`. */
  private _bearerPolicy(token: () => Promise<string>): PipelinePolicy {
    return {
      name: 'leyyoSmsAcsBearer',
      sendRequest: async (request, next) => {
        request.headers.set('Authorization', `Bearer ${await token()}`);
        return next(request);
      },
    };
  }

  /**
   * Runs the first token request within `limitMs` (`0` for no limit).
   * @throws {SmsTimeoutError} when it takes longer.
   */
  private async _limited(running: Promise<unknown>, limitMs: number): Promise<void> {
    if (limitMs === 0) {
      await running;
      return;
    }
    // A late failure, after the limit, is not left unhandled.
    running.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new SmsTimeoutError({ connection: this.name, op: 'connect' }));
      }, limitMs);
    });
    try {
      await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The error of an answer with an error status: by ACS's code, a validation error of the
   * recipients as an invalid number, then by the status.
   */
  private _errorOf(response: PipelineResponse): Error {
    const body = this._jsonOf(response);
    const code = this._codeOf(body) ?? response.headers.get('x-ms-error-code');
    const cls =
      CODES[code ?? ''] ??
      (response.status === 400 && this._isRecipientInvalid(body)
        ? SmsInvalidNumberError
        : this.classOfStatus(response.status));
    return new cls({
      connection: this.name,
      op: 'send',
      status: response.status,
      ...(code === undefined ? {} : { errorCode: code }),
    });
  }

  /** `error.code` of an error answer. */
  private _codeOf(body: unknown): string | undefined {
    if (typeof body === 'object' && body !== null && 'error' in body) {
      const { error } = body;
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof error.code === 'string'
      ) {
        return error.code;
      }
    }
    return undefined;
  }

  /** Whether a validation answer (`errors` by field) names the recipients. */
  private _isRecipientInvalid(body: unknown): boolean {
    if (typeof body !== 'object' || body === null || !('errors' in body)) {
      return false;
    }
    const { errors } = body;
    return (
      typeof errors === 'object' &&
      errors !== null &&
      Object.keys(errors).some((k) => RECIPIENT_FIELD.test(k))
    );
  }

  /** The body of an answer as JSON; `undefined` when it is none. */
  private _jsonOf(response: PipelineResponse): unknown {
    try {
      return response.bodyAsText === undefined || response.bodyAsText === null
        ? undefined
        : (JSON.parse(response.bodyAsText) as unknown);
    } catch {
      return undefined;
    }
  }

  /** Whether an `http:` endpoint is this machine. */
  private _isLoopback(endpoint: string): boolean {
    const { protocol, hostname } = new URL(endpoint);
    return protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
  }
}
