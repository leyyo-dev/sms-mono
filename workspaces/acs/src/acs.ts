import { randomUUID } from 'node:crypto';
import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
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
  type SmsReport,
  type SmsSettings,
  type WireReport,
  type WireSms,
  type SmsTransport,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
  type HttpClientConfig,
} from '@leyyo/http';
import { azureHmacSigner, parseAzureConnectionString } from '@leyyo/http-signers';
import { azureCredentials } from '@leyyo/cloud-azure';
import {
  SMS_ACS_API_VERSION,
  SMS_ACS_MAX_RECIPIENTS,
  SMS_ACS_MAX_TEXT,
  SMS_ACS_SCOPE,
  SmsAcsConfig,
  type SmsAcsOptions,
} from './config/acs.config.ts';
import { eventGridReader } from './event-grid-reader.ts';
import { EventGridValidator } from './event-grid-validator.ts';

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
/** The errors of `@azure/identity` that mean no token: a refused identity or no source at all. */
const ENTRA_ERRORS: ReadonlySet<string> = new Set([
  'AuthenticationError',
  'AggregateAuthenticationError',
  'CredentialUnavailableError',
]);

const CONNECT_TIMEOUT_MS = 10_000;

/**
 * The hosts a `validationUrl` of Event Grid may name: the resource provider of a region of the
 * global cloud, as Microsoft's example shows it (`rp-eastus2.eventgrid.azure.net`). Nothing else
 * is ever called.
 */
const VALIDATION_HOST = /^rp-[a-z0-9]+\.eventgrid\.azure\.net$/;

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
 * Azure Communication Services SMS over `POST {endpoint}/sms` of its REST API, through `HttpClient`
 * of `@leyyo/http`, without the Azure SDK: the access key signs every request with HMAC-SHA256 in
 * the `Authorization` header (`azureHmacSigner` of `@leyyo/http-signers`); with Entra ID, the token
 * of `@leyyo/cloud-azure` (`@azure/identity`) goes in the same header as a bearer token. The
 * application attaches an http-client provider (`@leyyo/http-fetch`).
 * `SmsAcs.configure(SMS_ACS_CONFIG)` reads `SMS_ACS_*`, `.configure({ connectionString, from })`
 * or `.configure({ endpoint, tenantId, clientId, clientSecret, from })` (or any other Entra ID
 * source of `@leyyo/cloud-azure`, `DefaultAzureCredential` without one) takes the options.
 *
 * One request carries up to 100 recipients; ACS answers `202` with a result per recipient, so a
 * number ACS refuses is a refused result. The reference (else the first tag) goes as `tag`;
 * templates, scheduling and a validity are refused (the API has none).
 */
export class SmsAcs extends SmsBase<HttpClient, SmsAcsOptions> {
  /** The Entra ID token provider; `undefined` with the access key. */
  private _token: (() => Promise<string>) | undefined;
  /** The version of the SMS API of the requests. */
  private _apiVersion = SMS_ACS_API_VERSION;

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
   * When the `GET`s of a `validationUrl` go out, each counted from the one before (the first from
   * the validation event): the next one only after a failed one. The first waits, since Event Grid
   * takes the `GET` once the endpoint answered the validation event with `200`. A test shortens
   * them.
   */
  protected validationDelaysMs: readonly number[] = [2_000, 10_000, 30_000];

  /**
   * Event Grid events of the resource (JSON): the secret of the address (`reportSecret`, the
   * query parameter `secret`; Event Grid signs nothing and sends the query of the endpoint with
   * every delivery), then one report per `Microsoft.Communication.SMSDeliveryReportReceived`
   * event, in the Event Grid schema (an array) or the CloudEvents 1.0 schema (an object, or an
   * array of them); other events give none. A `Microsoft.EventGrid.SubscriptionValidationEvent`
   * gives no report: its `validationUrl` is called after the answer (the manual handshake), when
   * it is `https` on an Event Grid host (`isValidationUrl`), and refused otherwise.
   * @see https://learn.microsoft.com/azure/event-grid/communication-services-telephony-sms-events
   * @see https://learn.microsoft.com/azure/event-grid/end-point-validation-event-grid-events-schema
   * @see https://learn.microsoft.com/azure/event-grid/security-authentication
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const events = eventGridReader.eventsOf(wire.body);
    if (events === undefined) {
      throw this.refuseReport('a body that is no JSON array or object');
    }
    return events.flatMap((event): SmsReport[] => {
      if (eventGridReader.isValidation(event)) {
        this._validateLater(eventGridReader.validationUrlOf(event));
        return [];
      }
      const report = eventGridReader.reportOf(event);
      return report === undefined ? [] : [report];
    });
  }

  /**
   * Whether a `validationUrl` may be called: `https`, without credentials, on the resource
   * provider of a region of Event Grid (`rp-<region>.eventgrid.azure.net`, on any port: Event
   * Grid uses 553). The body of a webhook names the address, so anything else would let its sender
   * make this server call a host of its choice. A subclass may let through the hosts of another
   * Azure cloud, or a test its fake.
   */
  protected isValidationUrl(url: URL): boolean {
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      VALIDATION_HOST.test(url.hostname)
    );
  }

  /**
   * Plans the `GET` of the `validationUrl` of a subscription validation event.
   * @throws {SmsReportSignatureError} for an event without one, or one that may not be called.
   */
  private _validateLater(url: URL | undefined): void {
    if (url === undefined) {
      throw this.refuseReport('a subscription validation without a validationUrl');
    }
    if (!this.isValidationUrl(url)) {
      throw this.refuseReport('a validationUrl that is not https on an Event Grid host');
    }
    new EventGridValidator(this.name).plan(url, this.validationDelaysMs);
  }

  /**
   * The endpoint the driver calls, from the connection string or the options, for the transport
   * policy of `@leyyo/core` (common-1660): the access key signs every request and Entra ID sends a
   * bearer token, so neither goes over plain HTTP off loopback without an exception. A connection
   * string that cannot be read is left to the open, which reports it.
   */
  protected override transportOf(options: SmsAcsOptions): readonly SmsTransport[] {
    if (options.connectionString !== undefined) {
      try {
        return [{ address: parseAzureConnectionString(options.connectionString).endpoint }];
      } catch {
        return [];
      }
    }
    return options.endpoint === undefined ? [] : [{ address: options.endpoint }];
  }

  /**
   * Creates the client with the access key's signature, or with the Entra ID token of
   * `@leyyo/cloud-azure`, taking the first token within the connect limit (a wrong tenant, client
   * or secret stops the start).
   * @throws {DeveloperError} `leyyo.sms.acs.missing-credentials`,
   * `leyyo.sms.acs.repeated-credential`,
   * `leyyo.http.signers.invalid-connection-string`, `leyyo.cloud.azure.*`.
   */
  protected async open(): Promise<HttpClient> {
    const options = this.resolved();
    this._apiVersion = options.apiVersion ?? SMS_ACS_API_VERSION;
    const timeoutMs = options.callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    let auth: Pick<HttpClientConfig, 'baseUrl' | 'signer' | 'tokenProvider'>;
    if (options.connectionString !== undefined && azureCredentials.hasSource(options)) {
      throw new DeveloperError(
        'leyyo.sms.acs.repeated-credential',
        'An ACS SMS connection takes its connection string or Entra ID options, not both',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The client authenticates one way; with both it would be unclear which one the requests use.',
          fix: 'Keep SMS_ACS_CONNECTION_STRING (the access key), or SMS_ACS_ENDPOINT with the Entra ID options (SMS_ACS_CLIENT_SECRET, _CLIENT_CERTIFICATE_PATH, _FEDERATED_TOKEN_FILE, _MANAGED_IDENTITY_CLIENT_ID).',
        },
      );
    }
    if (options.connectionString !== undefined) {
      const { endpoint, accessKey } = parseAzureConnectionString(options.connectionString);
      auth = { baseUrl: endpoint, signer: azureHmacSigner({ accessKey }) };
    } else {
      const endpoint = this._entraEndpointOf(options);
      const token = this._tokenOf(options);
      await this._limited(token(), options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
      this._token = token;
      auth = { baseUrl: endpoint, tokenProvider: this.preparedToken(token) };
    }
    return new HttpClient({
      ...this.insecureOption(),
      name: 'acs',
      ...auth,
      baseUrl: (auth.baseUrl ?? '').replace(/\/+$/, ''),
      // A third party: no correlation id, no baggage.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      // 0 leaves the time to the client's provider.
      ...(timeoutMs === 0 ? {} : { timeoutMs }),
    });
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own; the next open takes a new token.
    this._token = undefined;
    return Promise.resolve();
  }

  protected override async pingServer(_native: HttpClient, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    // With Entra ID, the kept token or a new one; ACS has no free call every sender may make.
    await this._token?.();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { status, body } = await native.post('/sms', this._bodyOf(wire), {
      query: { 'api-version': this._apiVersion },
      headers: { Accept: 'application/json' },
      signal,
      retry: false,
    });
    return { results: this._resultsOf(wire, status, body) };
  }

  protected errorClassOf(e: unknown): SmsErrorClass | undefined {
    // Entra ID refused the identity, or no source of @azure/identity could give a token.
    if (e instanceof Error && ENTRA_ERRORS.has(e.name)) {
      return SmsAuthenticationError;
    }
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
    // An error status: ACS's code, a validation answer about the recipients, then the status.
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    const body = e.sensitive['body'];
    const byCode = CODES[this._codeOf(body) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    return status === 400 && this._isRecipientInvalid(body)
      ? SmsInvalidNumberError
      : this.classOfStatus(status);
  }

  /**
   * What the SMS API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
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
  private _resultsOf(wire: WireSms, status: number, body: unknown): SmsRecipientResult[] {
    const byNumber = this._itemsOf(body);
    const fail = (): never => {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send', status });
    };
    const results = wire.to.map((to): SmsRecipientResult => {
      const item = byNumber.get(to.replace(/^\+/, '')) ?? fail();
      if (item.successful === true) {
        const id = item.messageId;
        return typeof id === 'string' && id !== ''
          ? { to, isAccepted: true, messageId: id }
          : fail();
      }
      const itemStatus = typeof item.httpStatusCode === 'number' ? item.httpStatusCode : undefined;
      const message = typeof item.errorMessage === 'string' ? item.errorMessage : undefined;
      return { to, isAccepted: false, reason: message ?? String(itemStatus ?? 'refused') };
    });
    if (results.every((r) => !r.isAccepted)) {
      const first = byNumber.get(wire.to[0]?.replace(/^\+/, '') ?? '');
      const firstStatus = typeof first?.httpStatusCode === 'number' ? first.httpStatusCode : 400;
      // A refusal of one recipient is about its number; anything else by its status.
      const cls = firstStatus === 400 ? SmsInvalidNumberError : this.classOfStatus(firstStatus);
      throw new cls({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        status: firstStatus,
        reason: results[0]?.reason,
      });
    }
    return results;
  }

  /** The results of `value` of an answer by their number, without `+`. */
  private _itemsOf(body: unknown): Map<string, AcsItem> {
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
   * The endpoint of the Entra ID mode.
   * @throws {DeveloperError} `leyyo.sms.acs.missing-credentials`.
   */
  private _entraEndpointOf(options: SmsAcsOptions): string {
    const { endpoint } = options;
    if (endpoint === undefined) {
      throw new DeveloperError(
        'leyyo.sms.acs.missing-credentials',
        'An ACS SMS connection needs a connection string, or an endpoint with Entra ID',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'ACS takes the access key of the resource (its connection string) or an Entra ID token of an identity with a role on the resource.',
          fix: 'Give SMS_ACS_CONNECTION_STRING, or SMS_ACS_ENDPOINT (with the Entra ID options of @leyyo/cloud-azure, or DefaultAzureCredential without them).',
        },
      );
    }
    return endpoint;
  }

  /** The token provider of Entra ID: `@leyyo/cloud-azure`, for the scope of ACS. */
  private _tokenOf(options: SmsAcsOptions): () => Promise<string> {
    return azureCredentials.bearerOf(azureCredentials.credentialOf(options), SMS_ACS_SCOPE);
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
        reject(new SmsTimeoutError({ connection: this.name, driver: this.tech, op: 'connect' }));
      }, limitMs);
    });
    try {
      await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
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
}
