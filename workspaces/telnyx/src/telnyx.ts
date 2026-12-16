import { createPublicKey, verify, type KeyObject } from 'node:crypto';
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
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsSettings,
  type WireSms,
  type SmsReport,
  type SmsReportStatus,
  type WireReport,
  type SmsTransport,
} from '@leyyo/sms';
import { webhookHmac } from '@leyyo/webhook-signature';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_TELNYX_BASE_URL,
  SmsTelnyxConfig,
  type SmsTelnyxOptions,
} from './config/telnyx.config.ts';

/** The statuses of the recipients of Telnyx's messaging webhooks. */
const TELNYX_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  queued: 'queued',
  sending: 'queued',
  sent: 'sent',
  delivered: 'delivered',
  sending_failed: 'failed',
  delivery_failed: 'failed',
  delivery_unconfirmed: 'unknown',
};

/** How far `telnyx-timestamp` may be from now: 5 minutes. */
const TELNYX_TOLERANCE_MS = 300_000;

/** The DER of an SPKI ed25519 public key before its 32 bytes (RFC 8410). */
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** The setup of `SmsTelnyx`: `.configure(...)`, `.attach()`. */
export class SmsTelnyxSetup extends SmsSetup<SmsTelnyx, SmsTelnyxOptions> {}

/** The answer of `POST /v2/messages`: the message in `data`. */
interface TelnyxAnswer {
  readonly data?: {
    readonly id?: unknown;
    readonly parts?: unknown;
    readonly to?: unknown;
  };
}

/** A recipient of the answer, with the status of its message. */
interface TelnyxRecipient {
  readonly status?: unknown;
}

/** How far ahead `send_at` may be: at least 5 minutes, at most 5 days. */
const MIN_SCHEDULE_MS = 5 * 60 * 1000;
const MAX_SCHEDULE_MS = 5 * 24 * 60 * 60 * 1000;

/** The statuses of a recipient that say its message was not sent. */
const FAILED = new Set(['sending_failed', 'delivery_failed', 'expired']);

/** Telnyx's error codes (`errors[0].code` of its answer, a string) that say more than the status. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '10001': SmsAuthenticationError, // the phone number (the sender) is inactive
  '10002': SmsInvalidNumberError, // an invalid phone number
  '10008': SmsTimeoutError, // the request timed out
  '10009': SmsAuthenticationError, // authentication failed
  '10010': SmsAuthenticationError, // authorization failed
  '10011': SmsQuotaError, // too many requests
  '10016': SmsInvalidNumberError, // the number is not in +E.164
  '10037': SmsUnavailableError, // the service is unavailable
  '10038': SmsAuthenticationError, // the feature is not permitted at the account's level
  '10039': SmsQuotaError, // a limit of the account's level is reached
  '20001': SmsAuthenticationError, // an invalid API key secret
  '20002': SmsAuthenticationError, // the API key is revoked
  '20003': SmsAuthenticationError, // the API key is forbidden
  '20006': SmsAuthenticationError, // an expired access token
  '20008': SmsAuthenticationError, // an invalid API key
  '20012': SmsAuthenticationError, // the account is inactive
  '20013': SmsAuthenticationError, // the account is blocked
  '20014': SmsAuthenticationError, // the account is not verified
  '20015': SmsAuthenticationError, // the feature is not enabled on the account
  '20016': SmsAuthenticationError, // the account is not level 1 verified
  '20017': SmsAuthenticationError, // the account is not level 2 verified
  '20100': SmsQuotaError, // insufficient funds
  '40001': SmsInvalidNumberError, // not routable: a landline or a non-routable number
  '40002': SmsRejectedError, // blocked as spam, temporarily
  '40003': SmsRejectedError, // blocked as spam, permanently
  '40004': SmsRejectedError, // rejected by the destination
  '40008': SmsRejectedError, // undeliverable: the carrier did not accept it
  '40009': SmsRejectedError, // an invalid message body
  '40010': SmsAuthenticationError, // the sender is not 10DLC registered
  '40011': SmsQuotaError, // the carrier's rate limit
  '40012': SmsInvalidNumberError, // the carrier deems the destination invalid
  '40013': SmsAuthenticationError, // the carrier deems the source invalid
  '40015': SmsRejectedError, // blocked by Telnyx's spam filter
  '40016': SmsQuotaError, // T-Mobile's 10DLC sending limit
  '40017': SmsRejectedError, // AT&T's 10DLC spam rejection
  '40018': SmsQuotaError, // AT&T's 10DLC sending limit
  '40020': SmsRejectedError, // blocked as artificial traffic inflation
  '40100': SmsAuthenticationError, // the number is not messaging enabled
  '40300': SmsRejectedError, // the recipient sent STOP
  '40301': SmsInvalidNumberError, // the 'to' address does not take this message type
  '40302': SmsRejectedError, // the message has too many parts
  '40305': SmsAuthenticationError, // an invalid 'from': not a number of the profile
  '40306': SmsAuthenticationError, // the profile has no alphanumeric sender id
  '40307': SmsAuthenticationError, // the sender id is not the profile's
  '40309': SmsAuthenticationError, // the destination region is not allowed on the profile
  '40310': SmsInvalidNumberError, // an invalid 'to' address
  '40311': SmsAuthenticationError, // an invalid profile secret
  '40312': SmsAuthenticationError, // the messaging profile is disabled
  '40313': SmsAuthenticationError, // the profile secret is missing
  '40314': SmsAuthenticationError, // messaging is disabled on the account
  '40315': SmsAuthenticationError, // an unhealthy 'from' address
  '40316': SmsRejectedError, // no content
  '40318': SmsQuotaError, // the message queue is full
  '40319': SmsInvalidNumberError, // the 'to' address is incompatible
  '40320': SmsAuthenticationError, // the 'from' address is temporarily unusable
  '40321': SmsAuthenticationError, // no usable number on the profile
  '40322': SmsRejectedError, // blocked for its content
  '40325': SmsAuthenticationError, // an invalid alphanumeric sender id
  '40328': SmsRejectedError, // the text is over the recommended size (`auto_detect`)
  '40329': SmsAuthenticationError, // the toll-free number is not verified
  '40330': SmsAuthenticationError, // the toll-free number is not provisioned
  '40331': SmsAuthenticationError, // the profile allows no destination
  '40333': SmsQuotaError, // the spend limit of the profile
};

/**
 * Telnyx over its Messaging API v2 (`POST https://api.telnyx.com/v2/messages`), through
 * `HttpClient` of `@leyyo/http`, without the SDK: a JSON body, the API key as a Bearer token.
 * `SmsTelnyx.configure(SMS_TELNYX_CONFIG)` reads `SMS_TELNYX_*`, `.configure({ apiKey })` takes
 * the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * Telnyx takes one recipient per call, so a message to several goes as several calls
 * (`deliverEach`); a number Telnyx refuses is a refused result. Templates and validity are
 * refused, references and tags dropped. Opening makes no call.
 */
export class SmsTelnyx extends SmsBase<HttpClient, SmsTelnyxOptions> {
  /** The setup of a Telnyx connection; `main` without a name. */
  static create(name?: string): SmsTelnyxSetup {
    return new SmsTelnyxSetup(
      name,
      (settings, n, _library, hooks) => new SmsTelnyx(n, settings, hooks),
      SmsTelnyxConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsTelnyxOptions, SmsTelnyxOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('telnyx', name, settings, undefined, hooks);
  }
  /**
   * A messaging webhook (`message.sent`, `message.finalized`, JSON): `telnyx-signature-ed25519` is
   * the base64 ed25519 signature of `{telnyx-timestamp}|{body}` under the account's public key
   * (`publicKey`), and the timestamp is within 5 minutes. One report per recipient (`to[]`);
   * other events give none.
   * @see https://developers.telnyx.com/docs/messaging/messages/receiving-webhooks
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    const key = this._publicKey();
    const timestamp = wire.headers['telnyx-timestamp'];
    const signature = wire.headers['telnyx-signature-ed25519'];
    if (timestamp === undefined || signature === undefined) {
      throw this.refuseReport('no telnyx-signature-ed25519 or telnyx-timestamp');
    }
    if (!webhookHmac.isFresh(timestamp, TELNYX_TOLERANCE_MS)) {
      throw this.refuseReport('telnyx-timestamp is outside 5 minutes');
    }
    const signed = Buffer.concat([Buffer.from(`${timestamp}|`, 'utf8'), wire.bytes]);
    if (
      !/^[A-Za-z0-9+/]+={0,2}$/.test(signature) ||
      !verify(null, signed, key, Buffer.from(signature, 'base64'))
    ) {
      throw this.refuseReport('telnyx-signature-ed25519 does not match');
    }
    const data = (this.reportJsonOf(wire)['data'] ?? {}) as Record<string, unknown>;
    const event = data['event_type'];
    const payload = (data['payload'] ?? {}) as Record<string, unknown>;
    const messageId = payload['id'];
    if (
      (event !== 'message.sent' && event !== 'message.finalized') ||
      typeof messageId !== 'string'
    ) {
      return [];
    }
    const errors = Array.isArray(payload['errors'])
      ? (payload['errors'] as Record<string, unknown>[])
      : [];
    const code = errors[0]?.['code'];
    const at = typeof data['occurred_at'] === 'string' ? new Date(data['occurred_at']) : undefined;
    const recipients = Array.isArray(payload['to'])
      ? (payload['to'] as Record<string, unknown>[])
      : [];
    return recipients.flatMap((r): SmsReport[] => {
      const providerStatus = typeof r['status'] === 'string' ? r['status'] : '';
      const to = r['phone_number'];
      return [
        {
          messageId,
          ...(typeof to === 'string' && to !== '' ? { to } : {}),
          status: TELNYX_STATUSES[providerStatus] ?? 'unknown',
          providerStatus,
          ...(typeof code === 'string' || typeof code === 'number' ? { reason: String(code) } : {}),
          ...(at === undefined || Number.isNaN(at.getTime()) ? {} : { at: at.toISOString() }),
        },
      ];
    });
  }

  /**
   * The public key of the options: 32 raw bytes or an SPKI DER, in base64.
   * @throws {DeveloperError} `leyyo.sms.telnyx.no-public-key` without one or for one that cannot be read.
   */
  private _publicKey(): KeyObject {
    const given = this.resolved().publicKey;
    const bytes = given === undefined ? undefined : Buffer.from(given, 'base64');
    try {
      if (bytes !== undefined && bytes.length > 0) {
        const der = bytes.length === 32 ? Buffer.concat([SPKI_PREFIX, bytes]) : bytes;
        return createPublicKey({ key: der, format: 'der', type: 'spki' });
      }
    } catch {
      // Not a key; the developer error below.
    }
    throw new DeveloperError(
      'leyyo.sms.telnyx.no-public-key',
      'Telnyx webhooks need the public key of the account',
      {
        connection: this.name,
        driver: this.tech,
        hint: 'Telnyx signs its webhooks with ed25519; the public key of the account checks them.',
        fix: 'Set SMS_TELNYX_PUBLIC_KEY to the public key of Mission Control (Keys & Credentials), base64.',
      },
    );
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsTelnyxOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.telnyx.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, profileSecret, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey === '') {
      throw new DeveloperError(
        'leyyo.sms.telnyx.missing-credentials',
        'A Telnyx connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Telnyx takes the API key of the account as a Bearer token.',
          fix: 'Give SMS_TELNYX_API_KEY of the Telnyx portal.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'telnyx',
        baseUrl: baseUrl ?? SMS_TELNYX_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider: () => Promise.resolve(apiKey),
        ...(profileSecret === undefined ? {} : { headers: { 'X-Profile-Secret': profileSecret } }),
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
      const { body } = await native.post<TelnyxAnswer | undefined>(
        'v2/messages',
        this._bodyOf(wire, to),
        { signal: each, retry: false },
      );
      return this._resultOf(to, body);
    });
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    const body = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const errors =
      typeof body === 'object' && body !== null && 'errors' in body ? body.errors : undefined;
    const [first] = Array.isArray(errors) ? (errors as unknown[]) : [];
    const code =
      typeof first === 'object' && first !== null && 'code' in first ? first.code : undefined;
    return typeof code === 'string' || typeof code === 'number' ? String(code) : undefined;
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
    const byCode = this._classOfCode(e.sensitive['body']);
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The class of the first error of an answer, `{ errors: [{ code, title, detail }] }`. */
  private _classOfCode(body: unknown): SmsErrorClass | undefined {
    const errors =
      typeof body === 'object' && body !== null && 'errors' in body ? body.errors : undefined;
    const [first] = Array.isArray(errors) ? (errors as unknown[]) : [];
    const code =
      typeof first === 'object' && first !== null && 'code' in first ? first.code : undefined;
    return typeof code === 'string' || typeof code === 'number' ? CODES[String(code)] : undefined;
  }

  /**
   * What the Messaging API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const { messagingProfileId } = this.resolved();
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // Telnyx's templates are not SMS ones.
      refuse('template');
    }
    // A number pool and an alphanumeric sender id both need the messaging profile.
    if (
      messagingProfileId === undefined &&
      (wire.from === undefined || wire.from.kind === 'alphanumeric')
    ) {
      refuse('from');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity; the profile's applies.
      refuse('validity');
    }
    if (wire.sendAt !== undefined) {
      const ahead = wire.sendAt.getTime() - Date.now();
      if (ahead < MIN_SCHEDULE_MS || ahead > MAX_SCHEDULE_MS) {
        refuse('send-at');
      }
    }
  }

  /** The body of one recipient: `to`, the sender, `text`, `type` and the optional fields. */
  private _bodyOf(wire: WireSms, to: string): Record<string, unknown> {
    const {
      messagingProfileId,
      webhookUrl,
      webhookFailoverUrl,
      useProfileWebhooks,
      autoDetect,
      encoding,
    } = this.resolved();
    const fields: Record<string, unknown> = {
      from: wire.from?.value,
      messaging_profile_id: messagingProfileId,
      to,
      text: wire.text,
      type: 'SMS',
      send_at: wire.sendAt?.toISOString(),
      webhook_url: webhookUrl,
      webhook_failover_url: webhookFailoverUrl,
      use_profile_webhooks: useProfileWebhooks,
      auto_detect: autoDetect,
      encoding,
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /**
   * The result of one recipient: `data.id`, `data.parts`, and the status of `data.to`.
   * @throws {SmsProviderError} for an answer without an id.
   */
  private _resultOf(to: string, body: TelnyxAnswer | undefined): SmsRecipientResult {
    const id = body?.data?.id;
    if (typeof id !== 'string' || id === '') {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    const recipients = body?.data?.to;
    const [recipient] = Array.isArray(recipients) ? (recipients as TelnyxRecipient[]) : [];
    const status = recipient?.status;
    if (typeof status === 'string' && FAILED.has(status)) {
      return { to, isAccepted: false, messageId: id, reason: status };
    }
    const segments = Number(body?.data?.parts);
    return {
      to,
      isAccepted: true,
      messageId: id,
      ...(Number.isInteger(segments) && segments > 0 ? { segments } : {}),
    };
  }
}
