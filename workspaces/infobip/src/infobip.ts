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
  oidcClientCredentials,
} from '@leyyo/http';
import { SmsInfobipConfig, type SmsInfobipOptions } from './config/infobip.config.ts';

/** The status groups of Infobip's delivery reports. */
const INFOBIP_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  ACCEPTED: 'queued',
  PENDING: 'sent',
  DELIVERED: 'delivered',
  UNDELIVERABLE: 'failed',
  EXPIRED: 'expired',
  REJECTED: 'rejected',
};

/** The setup of `SmsInfobip`: `.configure(...)`, `.attach()`. */
export class SmsInfobipSetup extends SmsSetup<SmsInfobip, SmsInfobipOptions> {}

/** One message of Infobip's answer: its recipient, id, status and parts. */
interface InfobipMessage {
  readonly messageId?: unknown;
  readonly destination?: unknown;
  readonly status?: { readonly groupName?: unknown; readonly name?: unknown } | null;
  readonly details?: { readonly messageCount?: unknown } | null;
}

/** The answer of `POST /sms/3/messages`. */
interface InfobipAnswer {
  readonly bulkId?: unknown;
  readonly messages?: readonly InfobipMessage[];
}

/** The longest validity Infobip keeps: 48 hours (a longer one is cut to it). */
const MAX_VALIDITY_MS = 48 * 60 * 60 * 1000;

/** How far ahead `sendAt` may be: 180 days. */
const MAX_SCHEDULE_MS = 180 * 24 * 60 * 60 * 1000;

/** The most parts of a text: Infobip rejects a longer one (`REJECTED_MESSAGE_TOO_LONG`). */
const MAX_PARTS = 25;

/** The status groups of a message Infobip did not take. */
const REFUSED_GROUPS: readonly unknown[] = ['REJECTED', 'UNDELIVERABLE'];

/**
 * Infobip's codes that say more than the status: the `name` of a message's status, and the
 * `messageId` of an older error answer (`requestError.serviceException`).
 */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  REJECTED_NETWORK: SmsInvalidNumberError, // a network out of coverage or not set up
  REJECTED_PREFIX_MISSING: SmsInvalidNumberError, // a number of a wrong prefix or length
  REJECTED_DESTINATION: SmsInvalidNumberError, // no operator has the prefix
  MISSING_TO: SmsInvalidNumberError, // no recipient
  REJECTED_DND: SmsRejectedError, // the recipient subscribed to Do Not Disturb
  REJECTED_DESTINATION_BLOCKLISTED: SmsRejectedError, // the recipient is blocklisted
  SIGNALS_BLOCKED: SmsRejectedError, // the anti-fraud filter
  REJECTED_MESSAGE_TOO_LONG: SmsRejectedError, // over 25 parts or 4,000 bytes
  REJECTED_DUPLICATE_MESSAGE_ID: SmsRejectedError, // a message id used before
  REJECTED_INVALID_UDH: SmsRejectedError, // a wrongly formatted message
  REJECTED_SOURCE: SmsAuthenticationError, // a sender not registered on the account
  REJECTED_SENDER: SmsAuthenticationError, // a sender blocklisted on the account
  REJECTED_ROUTE_NOT_AVAILABLE: SmsAuthenticationError, // the account has no route
  REJECTED_DESTINATION_NOT_REGISTERED: SmsAuthenticationError, // a test account's other number
  REJECTED_NOT_ENOUGH_CREDITS: SmsQuotaError, // no credit left
  REJECTED_PREPAID_PACKAGE_EXPIRED: SmsQuotaError, // the credit expired
  REJECTED_FLOODING_FILTER: SmsQuotaError, // too many messages to the number in an hour
  REJECTED_SYSTEM_ERROR: SmsProviderError, // Infobip failed
  UNAUTHORIZED: SmsAuthenticationError, // the credentials were refused
  TOO_MANY_REQUESTS: SmsQuotaError, // the rate limit
};

/**
 * Infobip over its SMS API (`POST /sms/3/messages`), through `HttpClient` of `@leyyo/http`,
 * without the SDK: one message with every recipient as a destination, authenticated with an API
 * key (`Authorization: App <key>`, the client's `signer`) or Basic of an Infobip user, or with a
 * `Bearer` token traded for that user (`shouldUseToken`; `oidcClientCredentials` of `@leyyo/http`
 * with `clientAuth: 'post'`, kept until it expires).
 * `SmsInfobip.configure(SMS_INFOBIP_CONFIG)` reads `SMS_INFOBIP_*`,
 * `.configure({ baseUrl, apiKey })` or `.configure({ baseUrl, username, password })` takes the
 * options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Infobip answers a status per recipient and the bulk id; a recipient it rejects is a refused
 * result. Templates are refused, tags dropped. Opening makes no call.
 */
export class SmsInfobip extends SmsBase<HttpClient, SmsInfobipOptions> {
  /** The setup of an Infobip connection; `main` without a name. */
  static create(name?: string): SmsInfobipSetup {
    return new SmsInfobipSetup(
      name,
      (settings, n, _library, hooks) => new SmsInfobip(n, settings, hooks),
      SmsInfobipConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsInfobipOptions, SmsInfobipOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('infobip', name, settings, undefined, hooks);
  }
  /**
   * The delivery reports of a v3 webhook (`{ results: [...] }`, JSON): checked by the secret of its
   * address (`reportSecret`, the query parameter `secret`), since Infobip signs no report.
   * @see https://www.infobip.com/docs/api/channels/sms/logs-and-status-reports/receive-outbound-sms-message-report-v3
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const results = this.reportJsonOf(wire)['results'];
    if (!Array.isArray(results)) {
      throw this.refuseReport('a body without results');
    }
    return results.flatMap((r: unknown): SmsReport[] => {
      const item = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      const status = (item['status'] ?? {}) as Record<string, unknown>;
      const error = (item['error'] ?? {}) as Record<string, unknown>;
      const messageId = item['messageId'];
      const group = typeof status['groupName'] === 'string' ? status['groupName'] : '';
      if (typeof messageId !== 'string' || messageId === '') {
        return [];
      }
      const to = item['to'];
      const reason =
        error['groupName'] !== 'OK' && typeof error['name'] === 'string'
          ? error['name']
          : undefined;
      const done = typeof item['doneAt'] === 'string' ? new Date(item['doneAt']) : undefined;
      return [
        {
          messageId,
          ...(typeof to === 'string' && to !== ''
            ? { to: to.startsWith('+') ? to : `+${to}` }
            : {}),
          status: INFOBIP_STATUSES[group] ?? 'unknown',
          providerStatus: typeof status['name'] === 'string' ? status['name'] : group,
          ...(reason === undefined ? {} : { reason }),
          ...(done === undefined || Number.isNaN(done.getTime()) ? {} : { at: done.toISOString() }),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsInfobipOptions): readonly SmsTransport[] {
    return [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.infobip.missing-base-url`,
   * `leyyo.sms.infobip.missing-credentials`, `leyyo.sms.infobip.two-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { baseUrl, apiKey, username, password, shouldUseToken, callTimeoutMs } = this.resolved();
    if (!baseUrl) {
      throw new DeveloperError(
        'leyyo.sms.infobip.missing-base-url',
        'An Infobip connection needs the base URL of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Every Infobip account has its own base URL (https://xxxxx.api.infobip.com), shown on the home page of the web interface and in the API docs when signed in.',
          fix: 'Give SMS_INFOBIP_BASE_URL=https://xxxxx.api.infobip.com.',
        },
      );
    }
    const hasBasic = Boolean(username) || Boolean(password);
    if (apiKey && hasBasic) {
      throw new DeveloperError(
        'leyyo.sms.infobip.two-credentials',
        'An Infobip connection takes an API key or a username and password, not both',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The API key goes as Authorization: App <key>, the user as Basic; one request carries one Authorization header, so the driver would have to guess which one is meant.',
          fix: 'Keep SMS_INFOBIP_API_KEY and unset SMS_INFOBIP_USERNAME and SMS_INFOBIP_PASSWORD, or the other way round.',
        },
      );
    }
    if (!apiKey && (!username || !password)) {
      throw new DeveloperError(
        'leyyo.sms.infobip.missing-credentials',
        'An Infobip connection needs an API key, or the username and the password of an Infobip user',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The driver authenticates with an API key of the account (App scheme) or with Basic of an Infobip user.',
          fix: 'Give SMS_INFOBIP_API_KEY (an API key with the SMS scope), or SMS_INFOBIP_USERNAME and SMS_INFOBIP_PASSWORD (a user that may send SMS).',
        },
      );
    }
    // Infobip takes the user only in the form body (client_secret_post).
    const tokenOf =
      shouldUseToken === true && !apiKey
        ? oidcClientCredentials({
            tokenUrl: new URL('/auth/1/oauth2/token', baseUrl).href,
            clientId: username ?? '',
            clientSecret: password ?? '',
            clientAuth: 'post',
          })
        : undefined;
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'infobip',
        baseUrl,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        ...(apiKey
          ? { signer: () => ({ authorization: `App ${apiKey}` }) }
          : tokenOf !== undefined
            ? { tokenProvider: this.preparedToken(tokenOf) }
            : { basicAuth: { user: username ?? '', password: password ?? '' } }),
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
    const { body } = await native.post<InfobipAnswer | undefined>(
      'sms/3/messages',
      this._requestOf(wire),
      { signal, retry: false },
    );
    const answered = body?.messages;
    if (!(answered instanceof Array)) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const results = wire.to.map((to, i) => this._resultOf(to, this._messageFor(answered, to, i)));
    if (results.every((r) => !r.isAccepted)) {
      // Every recipient rejected: the class of the first one's status.
      const reason = results[0]?.reason;
      const cls = (reason === undefined ? undefined : CODES[reason]) ?? SmsRejectedError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason });
    }
    const bulkId = body?.bulkId;
    return { ...(typeof bulkId === 'string' && bulkId !== '' ? { batchId: bulkId } : {}), results };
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
    const code = this._serviceCodeOf(e.sensitive['body']);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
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
      // The SMS API sends a text; Infobip's templates belong to other channels.
      refuse('template');
    }
    if ((wire.counted?.segments ?? 0) > MAX_PARTS) {
      refuse('text');
    }
    if (wire.validityMs !== undefined && wire.validityMs > MAX_VALIDITY_MS) {
      refuse('validity');
    }
    if (wire.sendAt !== undefined && wire.sendAt.getTime() - Date.now() > MAX_SCHEDULE_MS) {
      refuse('send-at');
    }
  }

  /** The request: one message to every recipient, and the options of the request. */
  private _requestOf(wire: WireSms): Record<string, unknown> {
    const { notifyUrl, entityId, applicationId } = this.resolved();
    const platform = this._defined({ entityId, applicationId });
    const options = this._defined({
      validityPeriod:
        wire.validityMs === undefined
          ? undefined
          : { amount: Math.ceil(wire.validityMs / 1000), timeUnit: 'SECONDS' },
      platform: Object.keys(platform).length === 0 ? undefined : platform,
    });
    const webhooks = this._defined({
      delivery: notifyUrl === undefined ? undefined : { url: notifyUrl },
      callbackData: wire.reference,
    });
    const from = wire.from;
    const message = this._defined({
      sender: from === undefined ? undefined : this._numberOf(from.value),
      destinations: wire.to.map((to) => ({ to: this._numberOf(to) })),
      content: { text: wire.text },
      options: Object.keys(options).length === 0 ? undefined : options,
      webhooks: Object.keys(webhooks).length === 0 ? undefined : webhooks,
    });
    return {
      messages: [message],
      options: this._defined({
        // `Z` of Java's date format: `+0000`, not `Z`.
        schedule:
          wire.sendAt === undefined
            ? undefined
            : { sendAt: wire.sendAt.toISOString().replace(/Z$/, '+0000') },
        includeSmsCountInResponse: true,
      }),
    };
  }

  /** The answered message of a recipient: by its number, else at its position. */
  private _messageFor(
    answered: readonly InfobipMessage[],
    to: string,
    index: number,
  ): InfobipMessage | undefined {
    const number = this._numberOf(to);
    return answered.find((m) => m.destination === number) ?? answered[index];
  }

  /**
   * The result of one recipient: refused for a status of the groups `REJECTED` and
   * `UNDELIVERABLE` with the status's name as `reason`, else its id and parts.
   */
  private _resultOf(to: string, message: InfobipMessage | undefined): SmsRecipientResult {
    const status = message?.status;
    const name = typeof status?.name === 'string' ? status.name : undefined;
    if (message === undefined || REFUSED_GROUPS.includes(status?.groupName)) {
      return { to, isAccepted: false, reason: name ?? 'REJECTED' };
    }
    const id = message.messageId;
    const parts = Number(message.details?.messageCount);
    return {
      to,
      isAccepted: true,
      ...(typeof id === 'string' && id !== '' ? { messageId: id } : {}),
      ...(Number.isInteger(parts) && parts > 0 ? { segments: parts } : {}),
    };
  }

  /** The `messageId` of an older error answer: `requestError.serviceException.messageId`. */
  private _serviceCodeOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null || !('requestError' in answer)) {
      return undefined;
    }
    const request = answer.requestError;
    if (typeof request !== 'object' || request === null || !('serviceException' in request)) {
      return undefined;
    }
    const service = request.serviceException;
    if (typeof service !== 'object' || service === null || !('messageId' in service)) {
      return undefined;
    }
    return typeof service.messageId === 'string' ? service.messageId : undefined;
  }

  /** A number or a numeric sender as Infobip writes it: without `+`. */
  private _numberOf(value: string): string {
    return value.startsWith('+') ? value.slice(1) : value;
  }

  /** The fields that are given. */
  private _defined(fields: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }
}
