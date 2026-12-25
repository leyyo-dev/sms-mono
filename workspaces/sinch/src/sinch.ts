import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsRejectedError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsSettings,
  type WireSms,
  type SmsReport,
  type WireReport,
  type SmsTransport,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
  OidcAnswerError,
  oidcClientCredentials,
  OidcTokenRefusedError,
  type TokenProvider,
} from '@leyyo/http';
import {
  SMS_SINCH_BASE_URLS,
  SMS_SINCH_CONVERSATION_BASE_URLS,
  SMS_SINCH_OAUTH_BASE_URLS,
  SMS_SINCH_TOKEN_URL,
  SmsSinchConfig,
  type SmsSinchApi,
  type SmsSinchOptions,
  type SmsSinchRegion,
} from './config/sinch.config.ts';
import { sinchBatchReport } from './sinch-batch-report.ts';
import { sinchConversation } from './sinch-conversation.ts';

/** The setup of `SmsSinch`: `.configure(...)`, `.attach()`. */
export class SmsSinchSetup extends SmsSetup<SmsSinch, SmsSinchOptions> {}

/** The answer of `POST .../batches`, and the body of Sinch's errors. */
interface SinchAnswer {
  readonly id?: unknown;
  readonly code?: unknown;
}

/** The APIs a connection may send through (`api`). */
const APIS: readonly string[] = ['sms', 'conversation'];

/** The most recipients of a batch (`to`). */
const MAX_RECIPIENTS = 1000;

/** The longest `body` of a text batch, in characters. */
const MAX_TEXT = 2000;

/** The longest validity: `expire_at` is at most 3 days after `send_at`. */
const MAX_VALIDITY_MS = 3 * 24 * 60 * 60 * 1000;

/** Sinch's error codes (`code` of its answer) that say more than the status. */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  syntax_constraint_violation: SmsRejectedError, // a rule of the API broken
  syntax_invalid_json: SmsRejectedError, // a body Sinch cannot read
  syntax_invalid_parameter_format: SmsRejectedError, // a field in a wrong format
  blocked_account: SmsAuthenticationError, // the account is blocked
  illegal_number_type: SmsInvalidNumberError, // a number type the region does not take
  missing_callback_url: SmsRejectedError, // a report asked for without a callback URL
  unknown_group: SmsRejectedError, // a group of `to` that does not exist
};

/** The regions of Sinch's SMS API. */
const REGIONS: readonly string[] = Object.keys(SMS_SINCH_BASE_URLS);

/**
 * Sinch over its SMS REST API (`POST /xms/v1/{service_plan_id}/batches`), through `HttpClient`
 * of `@leyyo/http`, without the SDK: a JSON batch, the API token of a service plan as
 * `Authorization: Bearer`, or the OAuth 2.0 token of a project's access key
 * (`oidcClientCredentials`, US and Europe only). `SmsSinch.configure(SMS_SINCH_CONFIG)` reads
 * `SMS_SINCH_*`, `.configure({ servicePlanId, apiToken })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * One batch carries every recipient (up to 1,000), and Sinch answers its id only: every recipient
 * is accepted. Templates are refused, tags dropped. Opening makes no call.
 *
 * With `api: 'conversation'` the connection sends through the SMS channel of the Conversation API
 * (`POST /v1/projects/{project_id}/messages:send`), where Sinch points new projects: an app
 * (`appId`), the OAuth 2.0 token of the project's access key, one recipient per call
 * (`deliverEach`) answering its message id; templates, send times and validities are refused,
 * tags dropped, and `report` reads the signed `MESSAGE_DELIVERY` callbacks.
 */
export class SmsSinch extends SmsBase<HttpClient, SmsSinchOptions> {
  /** The setup of a Sinch connection; `main` without a name. */
  static create(name?: string): SmsSinchSetup {
    return new SmsSinchSetup(
      name,
      (settings, n, _library, hooks) => new SmsSinch(n, settings, hooks),
      SmsSinchConfig,
    );
  }

  /** The account of the URL: the service plan, or the project with OAuth 2.0. */
  private _account = '';

  /** The API the open connection sends through. */
  private _api: SmsSinchApi = 'sms';

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSinchOptions, SmsSinchOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('sinch', name, settings, undefined, hooks);
  }
  /**
   * A recipient delivery report (`recipient_delivery_report_sms`, JSON): checked by the secret of
   * its address (`reportSecret`, the query parameter `secret`), since Sinch signs no report. A
   * batch report gives none. A connection of the Conversation API reads its callbacks instead
   * (`_conversationReportsOf`).
   * @see https://developers.sinch.com/docs/sms/api-reference/sms/delivery-reports/deliveryreport.md
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    if (this._apiOf(this.resolved()) === 'conversation') {
      return this._conversationReportsOf(wire);
    }
    this.checkReportSecret(wire, this.resolved().reportSecret);
    return sinchBatchReport.reportsOf(this.reportJsonOf(wire));
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSinchOptions): readonly SmsTransport[] {
    return [
      ...(options.baseUrl === undefined ? [] : [{ address: options.baseUrl }]),
      ...(options.tokenUrl === undefined ? [] : [{ address: options.tokenUrl }]),
    ];
  }

  /**
   * Creates the client; makes no call. The API token wins over an access key; the Conversation
   * API takes the access key only.
   * @throws {DeveloperError} `leyyo.sms.sinch.missing-credentials`,
   * `leyyo.sms.sinch.invalid-region`, `leyyo.sms.sinch.invalid-api`,
   * `leyyo.sms.sinch.missing-conversation-credentials`,
   * `leyyo.sms.sinch.invalid-conversation-region`.
   */
  protected open(): Promise<HttpClient> {
    const options = this.resolved();
    const api = this._apiOf(options);
    const region = options.region ?? 'us';
    if (api === 'sms' && !REGIONS.includes(region)) {
      throw this._regionError(region);
    }
    const { baseUrl, tokenProvider } =
      api === 'conversation'
        ? this._conversationAuthOf(options, region)
        : this._authOf(options, region);
    this._api = api;
    const timeoutMs = options.callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'sinch',
        baseUrl,
        // A third party: no correlation id, no baggage; only its own token.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider,
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    if (this._api === 'conversation') {
      return this._deliverConversation(native, wire, signal);
    }
    this._check(wire);
    const path = `xms/v1/${encodeURIComponent(this._account)}/batches`;
    const { body } = await native.post<SinchAnswer | undefined>(path, this._batchOf(wire), {
      signal,
      retry: false,
    });
    const id = body?.id;
    if (typeof id !== 'string' || id === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    // Sinch answers the batch only: it took every recipient.
    return { batchId: id, results: wire.to.map((to) => ({ to, isAccepted: true })) };
  }

  protected errorClassOf(e: unknown): SmsErrorClass | undefined {
    // The signal of the send ran out, or the client's own limit.
    if (e instanceof HttpClientTimeoutError || e instanceof HttpClientCanceledError) {
      return SmsTimeoutError;
    }
    if (e instanceof HttpClientNetworkError) {
      return SmsUnavailableError;
    }
    // The token endpoint refused the access key, or answered no token.
    if (e instanceof OidcTokenRefusedError) {
      return SmsAuthenticationError;
    }
    if (e instanceof OidcAnswerError) {
      return SmsProviderError;
    }
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const answer = e.sensitive['body'];
    const status = e.params['status'];
    if (this._api === 'conversation') {
      return this._conversationClassOf(answer, status);
    }
    const code =
      typeof answer === 'object' && answer !== null && 'code' in answer ? answer.code : undefined;
    const byCode = typeof code === 'string' ? CODES[code] : undefined;
    if (byCode !== undefined) {
      return byCode;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * The status name of a Conversation API error (`error.status`: `INVALID_ARGUMENT`,
   * `UNAUTHENTICATED`), the `reason` of the mapped class; none for the SMS REST API.
   */
  protected override errorReasonOf(e: unknown): string | undefined {
    return this._api === 'conversation' && e instanceof BaseError
      ? sinchConversation.statusOf(e.sensitive['body'])
      : undefined;
  }

  /**
   * What a text batch cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // A text batch has no templates of the provider; its `parameters` fill the text itself.
      refuse('template');
    }
    if (wire.to.length > MAX_RECIPIENTS) {
      refuse('to');
    }
    if ((wire.text ?? '').length > MAX_TEXT) {
      refuse('text');
    }
    if (wire.validityMs !== undefined && wire.validityMs > MAX_VALIDITY_MS) {
      refuse('validity');
    }
  }

  /** The text batch: every recipient, the sender, the body and the optional fields. */
  private _batchOf(wire: WireSms): Record<string, unknown> {
    const { deliveryReport, callbackUrl, maxParts } = this.resolved();
    const start = wire.sendAt?.getTime() ?? Date.now();
    const fields: Record<string, unknown> = {
      from: wire.from?.value,
      to: wire.to,
      body: wire.text,
      type: 'mt_text',
      delivery_report: deliveryReport,
      send_at: wire.sendAt?.toISOString(),
      expire_at:
        wire.validityMs === undefined ? undefined : new Date(start + wire.validityMs).toISOString(),
      callback_url: callbackUrl,
      client_reference: wire.reference,
      max_number_of_message_parts: maxParts,
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /**
   * The address and the token of the connection, and its account: the service plan with its API
   * token, else the project with the OAuth 2.0 token of its access key.
   * @throws {DeveloperError} `leyyo.sms.sinch.missing-credentials`,
   * `leyyo.sms.sinch.invalid-region`.
   */
  private _authOf(
    options: SmsSinchOptions,
    region: SmsSinchRegion,
  ): { baseUrl: string; tokenProvider: TokenProvider } {
    const { servicePlanId, apiToken, projectId, keyId, keySecret } = options;
    if (this._isSet(apiToken) && this._isSet(servicePlanId)) {
      this._account = servicePlanId;
      return {
        baseUrl: options.baseUrl ?? SMS_SINCH_BASE_URLS[region],
        tokenProvider: () => Promise.resolve(apiToken),
      };
    }
    if (this._isSet(projectId) && this._isSet(keyId) && this._isSet(keySecret)) {
      const baseUrl = options.baseUrl ?? SMS_SINCH_OAUTH_BASE_URLS[region];
      if (baseUrl === undefined) {
        throw this._regionError(region);
      }
      this._account = projectId;
      return {
        baseUrl,
        tokenProvider: this._accessTokenOf(options, keyId, keySecret),
      };
    }
    throw new DeveloperError(
      'leyyo.sms.sinch.missing-credentials',
      'A Sinch connection needs a service plan and its API token, or a project and an access key',
      {
        connection: this.name,
        driver: this.tech,
        hint: 'Sinch takes the API token of a service plan (Bearer), or the OAuth 2.0 token of an access key of a project (US and Europe only).',
        fix: 'Give SMS_SINCH_SERVICE_PLAN_ID with SMS_SINCH_API_TOKEN, or SMS_SINCH_PROJECT_ID with SMS_SINCH_KEY_ID and SMS_SINCH_KEY_SECRET.',
      },
    );
  }

  /**
   * The API of the options: `sms` when missing.
   * @throws {DeveloperError} `leyyo.sms.sinch.invalid-api`.
   */
  private _apiOf(options: SmsSinchOptions): SmsSinchApi {
    const api = options.api ?? 'sms';
    if (!APIS.includes(api)) {
      throw new DeveloperError(
        'leyyo.sms.sinch.invalid-api',
        'The API of a Sinch connection is sms or conversation',
        {
          connection: this.name,
          driver: this.tech,
          api,
          hint: 'sms is the standalone SMS REST API (batches), conversation the SMS channel of the Conversation API, where Sinch points new projects.',
          fix: 'Give SMS_SINCH_API=sms or conversation, or leave it out for sms.',
        },
      );
    }
    return api;
  }

  /**
   * The address and the token of a Conversation API connection: the region of the app, the OAuth
   * 2.0 token of the project's access key; the project is the account of the URL.
   * @throws {DeveloperError} `leyyo.sms.sinch.missing-conversation-credentials`,
   * `leyyo.sms.sinch.invalid-conversation-region`.
   */
  private _conversationAuthOf(
    options: SmsSinchOptions,
    region: SmsSinchRegion,
  ): { baseUrl: string; tokenProvider: TokenProvider } {
    const { appId, projectId, keyId, keySecret } = options;
    if (
      !this._isSet(appId) ||
      !this._isSet(projectId) ||
      !this._isSet(keyId) ||
      !this._isSet(keySecret)
    ) {
      throw new DeveloperError(
        'leyyo.sms.sinch.missing-conversation-credentials',
        'A Sinch connection of the Conversation API needs an app, its project and an access key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The Conversation API sends from an app (app_id) of a project and takes the OAuth 2.0 token of an access key of that project; the API token of a service plan is of the SMS REST API only.',
          fix: 'Give SMS_SINCH_APP_ID, SMS_SINCH_PROJECT_ID, SMS_SINCH_KEY_ID and SMS_SINCH_KEY_SECRET.',
        },
      );
    }
    const baseUrl = options.baseUrl ?? SMS_SINCH_CONVERSATION_BASE_URLS[region];
    if (baseUrl === undefined) {
      throw new DeveloperError(
        'leyyo.sms.sinch.invalid-conversation-region',
        'The region of a Sinch connection of the Conversation API is us, eu or br',
        {
          connection: this.name,
          driver: this.tech,
          region,
          hint: 'The region picks the address of the API, https://{region}.conversation.api.sinch.com, and must be the one the app was created in.',
          fix: 'Give SMS_SINCH_REGION=us, eu or br, the region of the Conversation API app.',
        },
      );
    }
    this._account = projectId;
    return {
      baseUrl,
      tokenProvider: this._accessTokenOf(options, keyId, keySecret),
    };
  }

  /**
   * The OAuth 2.0 token of an access key, read within the time limit of a call. A token that could
   * not be read leaves the recipients `unsent`: no message left yet.
   */
  private _accessTokenOf(
    options: SmsSinchOptions,
    clientId: string,
    clientSecret: string,
  ): TokenProvider {
    const timeoutMs = options.callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    const read = oidcClientCredentials({
      tokenUrl: options.tokenUrl ?? SMS_SINCH_TOKEN_URL,
      clientId,
      clientSecret,
      // 0 leaves the time to the client's provider.
      ...(timeoutMs === 0 ? {} : { timeoutMs }),
    });
    return this.preparedToken(read);
  }

  /**
   * A send through the Conversation API: one call per recipient, each answering its message id.
   * @throws {SmsInvalidError} with the `field` of what the API cannot carry.
   */
  private _deliverConversation(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const field = sinchConversation.refusedFieldOf(wire);
    if (field !== undefined) {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    }
    const path = `v1/projects/${encodeURIComponent(this._account)}/messages:send`;
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const { body } = await native.post(path, this._conversationMessageOf(wire, to), {
        signal: each,
        retry: false,
      });
      const id = sinchConversation.messageIdOf(body);
      if (id === undefined) {
        throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
      }
      return { to, isAccepted: true, messageId: id };
    });
  }

  /** The body of `messages:send` for one recipient, from the message and the options. */
  private _conversationMessageOf(wire: WireSms, to: string): Record<string, unknown> {
    const { appId, callbackUrl, maxParts } = this.resolved();
    return sinchConversation.messageOf({
      appId,
      to,
      text: wire.text ?? '',
      from: wire.from?.value,
      maxParts,
      callbackUrl,
      reference: wire.reference,
    });
  }

  /** The class of a Conversation API error: what its answer says, then its status. */
  private _conversationClassOf(answer: unknown, status: unknown): SmsErrorClass | undefined {
    return typeof status !== 'number'
      ? undefined
      : (sinchConversation.classOf(answer, status) ?? this.classOfStatus(status));
  }

  /**
   * A callback of the Conversation API, checked by its signature with the secret of the webhook
   * (`webhookSecret`); a delivery receipt of the SMS channel answers one report.
   * @throws {SmsReportSignatureError} for one that cannot be verified; {DeveloperError}
   * `leyyo.sms.sinch.no-webhook-secret`.
   */
  private _conversationReportsOf(wire: WireReport): readonly SmsReport[] {
    const { webhookSecret } = this.resolved();
    if (!this._isSet(webhookSecret)) {
      throw new DeveloperError(
        'leyyo.sms.sinch.no-webhook-secret',
        'Callbacks of the Sinch Conversation API need the secret of their webhook',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The Conversation API signs a callback only when its webhook has a secret (x-sinch-webhook-signature, HMAC-SHA256); an unsigned callback cannot be told from a forged one.',
          fix: 'Set a secret on the webhook of the app (trigger MESSAGE_DELIVERY) and give the same value as SMS_SINCH_WEBHOOK_SECRET; with callbackUrl, secret_for_overridden_callback_urls of the app.',
        },
      );
    }
    const refusal = sinchConversation.refusalOf(wire, webhookSecret);
    if (refusal !== undefined) {
      throw this.refuseReport(refusal);
    }
    return sinchConversation.reportsOf(this.reportJsonOf(wire));
  }

  /** Whether an option is given and not empty. */
  private _isSet(value: string | undefined): value is string {
    return value !== undefined && value !== '';
  }

  /** The error of a region Sinch does not have, or that does not take OAuth 2.0. */
  private _regionError(region: string): DeveloperError {
    return new DeveloperError(
      'leyyo.sms.sinch.invalid-region',
      'The region of a Sinch connection is us, eu, au, br or ca; OAuth 2.0 takes us and eu only',
      {
        connection: this.name,
        driver: this.tech,
        region,
        hint: 'The region picks the address of the API: https://{region}.sms.api.sinch.com, or https://zt.{region}.sms.api.sinch.com for the token of an access key.',
        fix: 'Give SMS_SINCH_REGION=us, eu, au, br or ca; in au, br and ca use the API token of the service plan.',
      },
    );
  }
}
