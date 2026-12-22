import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsSetup,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsReport,
  type SmsReportStatus,
  type SmsSettings,
  SmsTimeoutError,
  type SmsTransport,
  SmsUnavailableError,
  type WireReport,
  type WireSms,
} from '@leyyo/sms';
import {
  WebhookHeaderAbsentError,
  webhookSignature,
  WebhookSignatureInvalidError,
  WebhookTimestampStaleError,
} from '@leyyo/webhook-signature';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { SmsBirdConfig, type SmsBirdOptions } from './config/bird.config.ts';

/** The setup of `SmsBird`: `.configure(...)`, `.attach()`. */
export class SmsBirdSetup extends SmsSetup<SmsBird, SmsBirdOptions> {}

/** The shortest validity Bird takes (`validity_period`): 60 seconds. */
export const SMS_BIRD_MIN_VALIDITY_MS = 60 * 1000;

/** The longest validity Bird takes (`validity_period`): 172,800 seconds, 2 days. */
export const SMS_BIRD_MAX_VALIDITY_MS = 172_800 * 1000;

/** The path of the send. */
const PATH = 'v1/sms/messages';

/** The form of a region code, as Bird's docs give it: two letters and an instance digit. */
const REGION = /^[a-z]{2}[0-9]+$/;

/** A workspace key: `bk_{region}_...`; its region picks the host. */
const WORKSPACE_KEY = /^bk_([a-z]{2}[0-9]+)_/;

/** The statuses of a send's answer that mean the message was not taken. */
const REFUSED_STATUSES: readonly string[] = ['rejected', 'failed', 'undelivered', 'expired'];

/** The statuses of a report that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/**
 * The outbound lifecycle events of an SMS (`type` of a webhook event) and what they report. Any
 * other type (`sms.received`, `sms_suppression.created`, a future one) answers no report.
 */
const BIRD_EVENTS: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  'sms.accepted': 'queued', // Bird has it and prepares the handoff
  'sms.sent': 'sent', // handed to the carrier
  'sms.delivered': 'delivered',
  'sms.undelivered': 'failed', // a failure that may clear later; Bird does not retry
  'sms.failed': 'failed',
  'sms.rejected': 'rejected', // refused before the handoff
  'sms.expired': 'expired',
};

/**
 * Bird's error codes (`error.code` of an error answer) that say more than the status. A sender
 * the workspace may never use is an authentication error; one that only the destination country
 * of a recipient refuses stays a refused recipient (`422`, by its status).
 * @see https://bird.com/docs/api/errors/E12xxx
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  E01010: SmsAuthenticationError, // 421: the key's region does not match the host
  E07001: SmsQuotaError, // 402: the wallet balance is too low
  E07003: SmsRejectedError, // 402: no price for the destination
  E07012: SmsAuthenticationError, // 402: the organization cannot be charged yet
  E12000: SmsUnavailableError, // 503: the SMS service is unavailable
  E12017: SmsAuthenticationError, // a reserved sender
  E12056: SmsAuthenticationError, // not a configured sender of the workspace
  E12087: SmsInvalidNumberError, // not a phone number the message can be sent to
  E12088: SmsAuthenticationError, // the ownership of the sender's number is not verified
  E12111: SmsQuotaError, // the daily spend limit of the destination country is reached
  E12138: SmsAuthenticationError, // 403: the key needs a messaging profile
  E12139: SmsAuthenticationError, // 403: not a sender of the key's messaging profile
};

/** The answer of `POST /v1/sms/messages` (`202`): the message as accepted. */
interface BirdMessage {
  readonly id?: unknown;
  readonly status?: unknown;
  readonly segments?: unknown;
  readonly last_error?: unknown;
}

/**
 * Bird over the SMS API of its platform (`POST /v1/sms/messages` on
 * `https://{region}.platform.bird.com`), through `HttpClient` of `@leyyo/http`, without the SDK:
 * a JSON body, a workspace API key as `Authorization: Bearer`. Not the legacy MessageBird API,
 * which is another API with its own keys. `SmsBird.configure(SMS_BIRD_CONFIG)` reads `SMS_BIRD_*`,
 * `.configure({ apiKey, category })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * A message has one recipient, so every recipient goes as a call of its own (`deliverEach`),
 * answering its message id and Bird's segment count. A template goes as Bird's stored template
 * with its parameters; a send time is refused, tags are dropped; the caller's reference goes as
 * `reference`, which comes back in the events. Opening makes no call.
 */
export class SmsBird extends SmsBase<HttpClient, SmsBirdOptions> {
  /** The setup of a Bird connection; `main` without a name. */
  static create(name?: string): SmsBirdSetup {
    return new SmsBirdSetup(
      name,
      (settings, n, _library, hooks) => new SmsBird(n, settings, hooks),
      SmsBirdConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsBirdOptions, SmsBirdOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('bird', name, settings, undefined, hooks);
  }

  /**
   * A webhook event (`{ type, timestamp, data }`), posted to a webhook endpoint or to a callback
   * URL, checked by the Standard Webhooks scheme Bird follows: `webhook-signature` holds
   * `v1,<base64>` entries, each the HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{raw body}`
   * keyed with the base64 part of a `whsec_` secret; any entry may match (two during a rotation),
   * and the timestamp is at most 5 minutes off. An outbound lifecycle event (`sms.accepted` to
   * `sms.expired`) answers one report; any other event is checked and answers none.
   * @see https://bird.com/docs/guides/webhooks
   * @see https://bird.com/docs/guides/sms/events
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this._checkSignature(wire);
    const json = this.reportJsonOf(wire);
    const type = this._textOf(json['type']) ?? '';
    const status = BIRD_EVENTS[type];
    const data = json['data'];
    if (status === undefined || typeof data !== 'object' || data === null || Array.isArray(data)) {
      return [];
    }
    const fields = data as Readonly<Record<string, unknown>>;
    const messageId = this._textOf(fields['sms_id']);
    if (messageId === undefined) {
      return [];
    }
    const to = this._textOf(fields['to']);
    const at = this._textOf(json['timestamp']);
    const done = at === undefined ? Number.NaN : Date.parse(at);
    const reason = this._errorCodeOf(fields['error']);
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to }),
        status,
        providerStatus: type,
        ...(ON_THE_WAY.includes(status) || reason === undefined ? {} : { reason }),
        ...(Number.isFinite(done) ? { at: new Date(done).toISOString() } : {}),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the region's is the provider's `https` address.
   */
  protected override transportOf(options: SmsBirdOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.bird.missing-api-key`, `leyyo.sms.bird.invalid-region`,
   * `leyyo.sms.bird.unknown-region`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.bird.missing-api-key',
        'A Bird connection needs an API key of the workspace',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Bird authenticates every call by a workspace API key (bk_{region}_...), sent as Authorization: Bearer; a key of the legacy MessageBird API is of another API.',
          fix: 'Give SMS_BIRD_API_KEY, a workspace API key of the Bird platform that may send SMS.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'bird',
        baseUrl: baseUrl ?? this._baseUrlOf(apiKey),
        // A third party: no correlation id, no baggage; only its own key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider: () => Promise.resolve(apiKey),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    this._check(wire);
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post(PATH, this._requestOf(wire, to), {
        headers: { Accept: 'application/json' },
        signal: each,
        retry: false,
      });
      return this._resultOf(to, body);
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
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const code = this._codeOf(e.sensitive['body']);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** Bird's code of an error answer (`E12087`, `E07001`), the `reason` of the mapped class. */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.sendAt !== undefined) {
      // `scheduled_at` is a preview field: Bird answers 422 SMSUnsupportedFeature to it.
      refuse('send-at');
    }
    const { validityMs } = wire;
    if (
      validityMs !== undefined &&
      (validityMs < SMS_BIRD_MIN_VALIDITY_MS || validityMs > SMS_BIRD_MAX_VALIDITY_MS)
    ) {
      // `validity_period` is 60 to 172,800 seconds.
      refuse('validity');
    }
  }

  /**
   * The request of one recipient: a text with the category of the connection, or a stored
   * template with its parameters (which carries no category); the sender, the reference, the
   * validity in whole seconds, the messaging profile and the callback URL when given.
   */
  private _requestOf(wire: WireSms, to: string): Record<string, unknown> {
    const { category, messagingProfileId, callbackUrl } = this.resolved();
    const { template, reference, validityMs } = wire;
    const content =
      template === undefined
        ? { text: wire.text ?? '', ...(category === undefined ? {} : { category }) }
        : {
            template: {
              id: template.id,
              ...(template.data === undefined ? {} : { parameters: template.data }),
            },
          };
    return {
      to,
      ...(wire.from === undefined ? {} : { from: wire.from.value }),
      ...content,
      ...(validityMs === undefined ? {} : { validity_period: Math.floor(validityMs / 1000) }),
      ...(reference === undefined ? {} : { reference }),
      ...(this._isSet(messagingProfileId) ? { messaging_profile_id: messagingProfileId } : {}),
      ...(this._isSet(callbackUrl) ? { options: { callback_url: callbackUrl } } : {}),
    };
  }

  /**
   * The result of one recipient: the `id` of its message and `segments.count`; refused for a
   * status that is not taken, with the code of `last_error`, else the status, as `reason`.
   * @throws {SmsProviderError} for an answer without an id.
   */
  private _resultOf(to: string, body: unknown): SmsRecipientResult {
    const message: BirdMessage = typeof body === 'object' && body !== null ? body : {};
    const id = this._textOf(message.id);
    if (id === undefined) {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    const status = this._textOf(message.status);
    if (status !== undefined && REFUSED_STATUSES.includes(status)) {
      return {
        to,
        isAccepted: false,
        messageId: id,
        reason: this._errorCodeOf(message.last_error) ?? status,
      };
    }
    const { segments } = message;
    const count =
      typeof segments === 'object' && segments !== null && 'count' in segments
        ? segments.count
        : undefined;
    return {
      to,
      isAccepted: true,
      messageId: id,
      ...(typeof count === 'number' && Number.isInteger(count) && count > 0
        ? { segments: count }
        : {}),
    };
  }

  /**
   * The address of the platform of the connection's region: the region of the options, else the
   * one the key names.
   * @throws {DeveloperError} `leyyo.sms.bird.invalid-region`, `leyyo.sms.bird.unknown-region`.
   */
  private _baseUrlOf(apiKey: string): string {
    const { region } = this.resolved();
    if (this._isSet(region)) {
      if (!REGION.test(region)) {
        throw new DeveloperError(
          'leyyo.sms.bird.invalid-region',
          'The region of a Bird connection is two letters and a digit, such as us1 or eu1',
          {
            connection: this.name,
            driver: this.tech,
            region,
            hint: 'The region picks the host of the API, https://{region}.platform.bird.com; us1 and eu1 are live.',
            fix: 'Give SMS_BIRD_REGION=us1 or eu1, the region of the organization, or leave it out: a workspace key (bk_us1_..., bk_eu1_...) names it.',
          },
        );
      }
      return `https://${region}.platform.bird.com`;
    }
    const named = WORKSPACE_KEY.exec(apiKey)?.[1];
    if (named === undefined) {
      throw new DeveloperError(
        'leyyo.sms.bird.unknown-region',
        'The API key of a Bird connection names no region, and the options give none',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'A workspace key of the Bird platform starts with bk_{region}_ and is valid only on https://{region}.platform.bird.com; a key of another form is not one of this API, or it is an organization master key (bm_...), which also needs a workspace the driver does not send.',
          fix: 'Give a workspace API key (bk_us1_... or bk_eu1_...) as SMS_BIRD_API_KEY, or the region as SMS_BIRD_REGION.',
        },
      );
    }
    return `https://${named}.platform.bird.com`;
  }

  /**
   * Checks the Standard Webhooks signature of an event with the secrets of the options.
   * @throws {SmsReportSignatureError} for an event that cannot be verified; {DeveloperError}
   * `leyyo.sms.bird.no-webhook-secret` when the options give no secret.
   */
  private _checkSignature(wire: WireReport): void {
    const { webhookSecret, callbackSecret } = this.resolved();
    const secrets = [webhookSecret, callbackSecret].filter((s) => this._isSet(s));
    if (secrets.length === 0) {
      throw new DeveloperError(
        'leyyo.sms.bird.no-webhook-secret',
        'Bird events need the signing secret of their webhook endpoint or of the callbacks',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Bird signs every event (Standard Webhooks): one posted to a webhook endpoint with the secret of that endpoint, one posted to a callback URL with the callback signing secret of the workspace; both start with whsec_ and are shown once.',
          fix: 'Set SMS_BIRD_WEBHOOK_SECRET to the secret answered when the endpoint was created (or rotated), or SMS_BIRD_CALLBACK_SECRET to the callback signing secret (Webhooks > Direct callbacks, rotate it once to see it).',
        },
      );
    }
    try {
      webhookSignature.verify({ body: wire.bytes, headers: wire.headers, secrets });
    } catch (e) {
      if (e instanceof WebhookHeaderAbsentError) {
        throw this.refuseReport('a webhook-id, webhook-timestamp or webhook-signature is missing');
      }
      if (e instanceof WebhookTimestampStaleError) {
        throw this.refuseReport('webhook-timestamp is more than 5 minutes off');
      }
      if (e instanceof WebhookSignatureInvalidError) {
        throw this.refuseReport('webhook-signature does not match');
      }
      throw e;
    }
  }

  /** The code of an error answer: `error.code` of the envelope (`E12087`). */
  private _codeOf(body: unknown): string | undefined {
    if (typeof body !== 'object' || body === null || !('error' in body)) {
      return undefined;
    }
    return this._errorCodeOf(body.error);
  }

  /** The `code` of an error object (the envelope's, `last_error` of a message, `error` of an event). */
  private _errorCodeOf(error: unknown): string | undefined {
    return typeof error === 'object' && error !== null && 'code' in error
      ? this._textOf(error.code)
      : undefined;
  }

  /** Whether an option is given and not empty. */
  private _isSet(value: string | undefined): value is string {
    return value !== undefined && value !== '';
  }

  /** A text as a string; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  }
}
