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
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_VONAGE_BASE_URL,
  SmsVonageConfig,
  type SmsVonageOptions,
} from './config/vonage.config.ts';

/** The statuses of Vonage's delivery receipts. */
const VONAGE_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  accepted: 'sent',
  buffered: 'sent',
  delivered: 'delivered',
  expired: 'expired',
  failed: 'failed',
  rejected: 'rejected',
  unknown: 'unknown',
};

/** The setup of `SmsVonage`: `.configure(...)`, `.attach()`. */
export class SmsVonageSetup extends SmsSetup<SmsVonage, SmsVonageOptions> {}

/** One part of the answer of `POST /sms/json`: its status, its id, the text of an error. */
interface VonagePart {
  readonly status?: unknown;
  readonly 'message-id'?: unknown;
  readonly 'error-text'?: unknown;
}

/** The answer of `POST /sms/json`: the parts of the message, always with HTTP 200. */
interface VonageAnswer {
  readonly 'message-count'?: unknown;
  readonly messages?: unknown;
}

/** The range of `ttl`, in milliseconds: 20 seconds to 7 days. */
const MIN_TTL_MS = 20_000;
const MAX_TTL_MS = 604_800_000;

/** The longest `client-ref`; a longer reference is dropped. */
const MAX_CLIENT_REF = 100;

/**
 * The error classes of the non-zero `status` of a part (Vonage's SMS API answers 200 with the
 * status in the body).
 */
const STATUSES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '1': SmsQuotaError, // throttled: faster than the account's limit
  '2': SmsRejectedError, // a required parameter is missing
  '3': SmsRejectedError, // a parameter has an invalid value
  '4': SmsAuthenticationError, // invalid credentials
  '5': SmsProviderError, // an internal error of the platform
  '6': SmsInvalidNumberError, // the platform could not process the message: an unknown number prefix
  '7': SmsRejectedError, // the number is barred (blacklisted)
  '8': SmsAuthenticationError, // the account is suspended
  '9': SmsQuotaError, // not enough credit
  '10': SmsQuotaError, // too many simultaneous connections
  '11': SmsAuthenticationError, // the account is not enabled for the HTTP SMS API
  '12': SmsRejectedError, // the message is too long
  '14': SmsAuthenticationError, // the signature could not be verified
  '15': SmsAuthenticationError, // the sender id is not allowed
  '17': SmsRejectedError, // the message was blocked
  '22': SmsRejectedError, // an invalid network code
  '23': SmsRejectedError, // an invalid callback address
  '29': SmsAuthenticationError, // a demo account sends only to whitelisted numbers
  '32': SmsAuthenticationError, // a signed request carried the API secret too
  '33': SmsInvalidNumberError, // the number is deactivated
};

/**
 * Vonage over its SMS API (`POST https://rest.nexmo.com/sms/json`), through `HttpClient` of
 * `@leyyo/http`, without the SDK: a form body, Basic authentication of the API key and secret.
 * `SmsVonage.configure(SMS_VONAGE_CONFIG)` reads `SMS_VONAGE_*`, `.configure({ apiKey, apiSecret })`
 * takes the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * The SMS API takes one recipient per call, so a message to several goes as several calls
 * (`deliverEach`); it answers HTTP 200 with a status per part, and a non-zero status is mapped to
 * its error class. Templates and scheduling are refused, tags dropped. Opening makes no call.
 */
export class SmsVonage extends SmsBase<HttpClient, SmsVonageOptions> {
  /** The setup of a Vonage connection; `main` without a name. */
  static create(name?: string): SmsVonageSetup {
    return new SmsVonageSetup(
      name,
      (settings, n, _library, hooks) => new SmsVonage(n, settings, hooks),
      SmsVonageConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsVonageOptions, SmsVonageOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('vonage', name, settings, undefined, hooks);
  }
  /**
   * A delivery receipt (DLR, a JSON body, or the query of a GET): checked by the secret of its
   * address (`reportSecret`, the query parameter `secret`), since an SMS API receipt is signed only
   * on request to Vonage. `msisdn` is the recipient (`to` is the sender).
   * @see https://developer.vonage.com/en/messaging/sms/guides/delivery-receipts
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields: Readonly<Record<string, unknown>> =
      wire.body.trim() === ''
        ? Object.fromEntries(new URL(wire.url ?? '', 'http://report.invalid').searchParams)
        : this.reportJsonOf(wire);
    const messageId = fields['messageId'];
    const providerStatus = typeof fields['status'] === 'string' ? fields['status'] : '';
    if (typeof messageId !== 'string' || messageId === '') {
      return [];
    }
    const to = fields['msisdn'];
    const code = fields['err-code'];
    const at = fields['message-timestamp'];
    return [
      {
        messageId,
        ...(typeof to === 'string' && to !== '' ? { to: to.startsWith('+') ? to : `+${to}` } : {}),
        status: VONAGE_STATUSES[providerStatus] ?? 'unknown',
        providerStatus,
        ...(typeof code === 'string' && code !== '' && code !== '0' ? { reason: code } : {}),
        ...(typeof at === 'string' && at !== ''
          ? { at: new Date(`${at.replace(' ', 'T')}Z`).toISOString() }
          : {}),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsVonageOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.vonage.missing-credentials`,
   * `leyyo.sms.vonage.invalid-message-class`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, apiSecret, messageClass, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey === '' || apiSecret === '') {
      throw new DeveloperError(
        'leyyo.sms.vonage.missing-credentials',
        'A Vonage connection needs the API key and the API secret',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The SMS API takes Basic authentication of the API key and secret of the account.',
          fix: 'Give SMS_VONAGE_API_KEY and SMS_VONAGE_API_SECRET of the Vonage dashboard.',
        },
      );
    }
    if (messageClass !== undefined && (messageClass < 0 || messageClass > 3)) {
      throw new DeveloperError(
        'leyyo.sms.vonage.invalid-message-class',
        'The message class of a Vonage connection is 0 to 3',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'message-class is the data coding scheme of the message: 0 (flash), 1, 2 or 3.',
          fix: 'Give SMS_VONAGE_MESSAGE_CLASS from 0 to 3, or leave it out.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'vonage',
        baseUrl: baseUrl ?? SMS_VONAGE_BASE_URL,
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

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    this._check(wire);
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post<VonageAnswer | undefined>(
        'sms/json',
        this._formOf(wire, to),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          signal: each,
          retry: false,
        },
      );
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
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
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
      // The SMS API has no templates.
      refuse('template');
    }
    if (wire.from === undefined) {
      // `from` is required: Vonage has no default sender.
      refuse('from');
    }
    if (wire.sendAt !== undefined) {
      // The SMS API sends at once.
      refuse('send-at');
    }
    if (
      wire.validityMs !== undefined &&
      (wire.validityMs < MIN_TTL_MS || wire.validityMs > MAX_TTL_MS)
    ) {
      refuse('validity');
    }
  }

  /**
   * The form of one recipient: `from`, `to` and the phone sender without `+`, `text`, `type` from
   * the encoding of the text, and the optional fields.
   */
  private _formOf(wire: WireSms, to: string): string {
    const { callback, statusReportReq, messageClass, accountRef, entityId, contentId } =
      this.resolved();
    const { reference } = wire;
    const fields: Record<string, string | undefined> = {
      from: wire.from?.kind === 'phone' ? wire.from.value.slice(1) : wire.from?.value,
      to: to.slice(1),
      text: wire.text,
      type: wire.counted?.encoding === 'ucs-2' ? 'unicode' : 'text',
      ttl: wire.validityMs === undefined ? undefined : String(Math.round(wire.validityMs)),
      'client-ref':
        reference !== undefined && reference.length <= MAX_CLIENT_REF ? reference : undefined,
      callback,
      'status-report-req': statusReportReq === undefined ? undefined : String(statusReportReq),
      'message-class': messageClass === undefined ? undefined : String(messageClass),
      'account-ref': accountRef,
      'entity-id': entityId,
      'content-id': contentId,
    };
    const form = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      if (value !== undefined) {
        form.append(name, value);
      }
    }
    return form.toString();
  }

  /**
   * The result of one recipient: the `message-id` of its first part, `message-count` as its
   * parts.
   * @throws {SmsQuotaError} and the other error classes of the first non-zero `status`
   * (`STATUSES`); {SmsProviderError} for an unknown status or an answer without an id.
   */
  private _resultOf(to: string, body: VonageAnswer | undefined): SmsRecipientResult {
    const parts: readonly VonagePart[] = Array.isArray(body?.messages)
      ? (body.messages as readonly VonagePart[])
      : [];
    const failed = parts.find((p) => String(p.status) !== '0');
    if (failed !== undefined) {
      const status = String(failed.status);
      const cls = STATUSES[status] ?? SmsProviderError;
      throw new cls({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason: `vonage-status-${status}`,
        $sensitive: { body },
      });
    }
    const id = parts[0]?.['message-id'];
    if (typeof id !== 'string' || id === '') {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    const segments = Number(body?.['message-count'] ?? parts.length);
    return {
      to,
      isAccepted: true,
      messageId: id,
      ...(Number.isInteger(segments) && segments > 0 ? { segments } : {}),
    };
  }
}
