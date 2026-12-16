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
  type SmsSettings,
  type WireSms,
  type SmsReport,
  type SmsReportStatus,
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
  SMS_SINCH_OAUTH_BASE_URLS,
  SMS_SINCH_TOKEN_URL,
  SmsSinchConfig,
  type SmsSinchOptions,
  type SmsSinchRegion,
} from './config/sinch.config.ts';

/** The statuses of Sinch's recipient delivery reports. */
const SINCH_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  Queued: 'queued',
  Dispatched: 'sent',
  Aborted: 'failed',
  Cancelled: 'failed',
  Failed: 'failed',
  Deleted: 'failed',
  Delivered: 'delivered',
  Expired: 'expired',
  Rejected: 'rejected',
  Unknown: 'unknown',
};

/** The setup of `SmsSinch`: `.configure(...)`, `.attach()`. */
export class SmsSinchSetup extends SmsSetup<SmsSinch, SmsSinchOptions> {}

/** The answer of `POST .../batches`, and the body of Sinch's errors. */
interface SinchAnswer {
  readonly id?: unknown;
  readonly code?: unknown;
}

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
   * batch report gives none.
   * @see https://developers.sinch.com/docs/sms/api-reference/sms/delivery-reports/deliveryreport.md
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const body = this.reportJsonOf(wire);
    const batchId = body['batch_id'];
    const providerStatus = typeof body['status'] === 'string' ? body['status'] : '';
    if (body['type'] !== 'recipient_delivery_report_sms' || typeof batchId !== 'string') {
      return [];
    }
    const to = body['recipient'];
    const code = body['code'];
    const at = body['operator_status_at'] ?? body['at'];
    const when = typeof at === 'string' ? new Date(at) : undefined;
    return [
      {
        messageId: batchId,
        ...(typeof to === 'string' && to !== '' ? { to: to.startsWith('+') ? to : `+${to}` } : {}),
        status: SINCH_STATUSES[providerStatus] ?? 'unknown',
        providerStatus,
        ...(providerStatus !== 'Delivered' && (typeof code === 'number' || typeof code === 'string')
          ? { reason: String(code) }
          : {}),
        ...(when === undefined || Number.isNaN(when.getTime()) ? {} : { at: when.toISOString() }),
      },
    ];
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
   * Creates the client; makes no call. The API token wins over an access key.
   * @throws {DeveloperError} `leyyo.sms.sinch.missing-credentials`,
   * `leyyo.sms.sinch.invalid-region`.
   */
  protected open(): Promise<HttpClient> {
    const options = this.resolved();
    const region = options.region ?? 'us';
    if (!REGIONS.includes(region)) {
      throw this._regionError(region);
    }
    const { baseUrl, tokenProvider } = this._authOf(options, region);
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
    const code =
      typeof answer === 'object' && answer !== null && 'code' in answer ? answer.code : undefined;
    const byCode = typeof code === 'string' ? CODES[code] : undefined;
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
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
        tokenProvider: oidcClientCredentials({
          tokenUrl: options.tokenUrl ?? SMS_SINCH_TOKEN_URL,
          clientId: keyId,
          clientSecret: keySecret,
        }),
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
