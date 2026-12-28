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
  type SmsReportStatus,
  type SmsSettings,
  type SmsTransport,
  type WireReport,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { SMS_SMSTO_BASE_URL, SmsSmstoConfig, type SmsSmstoOptions } from './config/smsto.config.ts';

/** The setup of `SmsSmsto`: `.configure(...)`, `.attach()`. */
export class SmsSmstoSetup extends SmsSetup<SmsSmsto, SmsSmstoOptions> {}

/** The most recipients of one scheduled send (one call): the limit of a `to` list of SMS.to. */
export const SMS_SMSTO_MAX_RECIPIENTS = 2000;

/**
 * The answer of `POST /sms/send`: `success`, `message` (a text), and `message_id` for one number or
 * `campaign_id` for a list; `data` lists the invalid fields of a 422.
 */
interface SmstoAnswer {
  readonly success?: unknown;
  readonly message?: unknown;
  readonly message_id?: unknown;
  readonly campaign_id?: unknown;
  readonly data?: unknown;
}

/** The statuses of SMS.to's status callbacks. */
const SMSTO_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  SENT: 'sent',
  DELIVERED: 'delivered',
  FAILED: 'failed',
  // Sent to the network without a final delivery flag: the outcome is not known.
  EXPIRED: 'unknown',
  REJECTED: 'rejected',
  NO_FUNDS: 'rejected',
  UNSUBSCRIBED: 'rejected',
};

/** The statuses of a report that are no failure, so they carry no reason. */
const NO_FAILURE: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/**
 * The texts of SMS.to's error answers (`message`, no code) that say more than the status; matched
 * at their start, case ignored.
 */
const TEXTS: readonly (readonly [RegExp, SmsErrorClass])[] = [
  [/^your balance is not enough/i, SmsQuotaError], // insufficient funds (400)
  [/^invalid api key or token/i, SmsAuthenticationError],
  [/^too many attempts/i, SmsQuotaError],
];

/**
 * SMS.to over its SMS API (`POST https://api.sms.to/sms/send`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: a JSON body, the API key as a Bearer token.
 * `SmsSmsto.configure(SMS_SMSTO_CONFIG)` reads `SMS_SMSTO_*`, `.configure({ apiKey })` takes the
 * options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * SMS.to answers a `message_id` only for a send to one number (a list gets a `campaign_id`), so a
 * message goes as one call per recipient (`deliverEach`) and every recipient gets the id its
 * status callbacks carry. A scheduled message goes as one call (the personalized form with
 * `scheduled_for`), answered by its campaign id. Templates and validity are refused, references
 * and tags dropped. Opening makes no call.
 */
export class SmsSmsto extends SmsBase<HttpClient, SmsSmstoOptions> {
  /** The setup of an SMS.to connection; `main` without a name. */
  static create(name?: string): SmsSmstoSetup {
    return new SmsSmstoSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsto(n, settings, hooks),
      SmsSmstoConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmstoOptions, SmsSmstoOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsto', name, settings, undefined, hooks);
  }

  /**
   * A status callback, a form or JSON (for a callback address ending in `#json`), checked by the
   * secret of its address (`reportSecret`, the query parameter `secret`), since SMS.to signs no
   * callback. One report: `messageId`, `phone`, `status`, `errorCode` as the reason. Callbacks of
   * another channel (Viber) or of the Verify API give none.
   * @see https://developers.sms.to/#webhook
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const isJson = (wire.headers['content-type'] ?? '').toLowerCase().includes('json');
    const fields: Readonly<Record<string, unknown>> = isJson
      ? this.reportJsonOf(wire)
      : this.reportFormOf(wire);
    const text = (key: string): string | undefined => {
      const value = fields[key];
      return typeof value === 'string' && value !== ''
        ? value
        : typeof value === 'number'
          ? String(value)
          : undefined;
    };
    const messageId = text('messageId');
    const type = text('type');
    const channel = text('channel');
    if (
      messageId === undefined ||
      (type !== undefined && type !== 'messaging') ||
      (channel !== undefined && channel !== 'sms')
    ) {
      return [];
    }
    const providerStatus = text('status') ?? '';
    const status = SMSTO_STATUSES[providerStatus.toUpperCase()] ?? 'unknown';
    const phone = text('phone');
    const reason = text('errorCode') ?? providerStatus;
    return [
      {
        messageId,
        ...(phone === undefined ? {} : { to: phone.startsWith('+') ? phone : `+${phone}` }),
        status,
        providerStatus,
        ...(NO_FAILURE.has(status) || reason === '' ? {} : { reason }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmstoOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsto.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smsto.missing-credentials',
        'An SMS.to connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMS.to takes the API key of the account as a Bearer token on every call.',
          fix: 'Give SMS_SMSTO_API_KEY, an API key of the SMS.to dashboard (API Clients).',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsto',
        baseUrl: baseUrl ?? SMS_SMSTO_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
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

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    if (wire.sendAt !== undefined) {
      const { body } = await native.post<SmstoAnswer | undefined>(
        'sms/send',
        this._scheduledOf(wire, wire.sendAt),
        { signal, retry: false },
      );
      const batchId = this._idOf(body, 'campaign_id');
      return { batchId, results: wire.to.map((to) => ({ to, isAccepted: true })) };
    }
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post<SmstoAnswer | undefined>(
        'sms/send',
        this._bodyOf(wire, to),
        { signal: each, retry: false },
      );
      const result: SmsRecipientResult = {
        to,
        isAccepted: true,
        messageId: this._idOf(body, 'message_id'),
      };
      return result;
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
    return this._classOfAnswer(e.sensitive['body'], typeof status === 'number' ? status : 0);
  }

  /**
   * The class of an error answer: its text first, then a 422 whose invalid field is `to`, then the
   * status (412, a request from an address off the key's allowlist, is an authentication error).
   * `undefined` for no status.
   */
  private _classOfAnswer(body: unknown, status: number): SmsErrorClass | undefined {
    const answer = (typeof body === 'object' && body !== null ? body : {}) as SmstoAnswer;
    const message = typeof answer.message === 'string' ? answer.message.trim() : '';
    const byText = TEXTS.find(([pattern]) => pattern.test(message))?.[1];
    if (byText !== undefined) {
      return byText;
    }
    const data = answer.data;
    if (status === 422 && typeof data === 'object' && data !== null && 'to' in data) {
      return SmsInvalidNumberError;
    }
    if (status === 412) {
      return SmsAuthenticationError;
    }
    return status === 0 ? undefined : this.classOfStatus(status);
  }

  /**
   * The id of a successful answer (`message_id` or `campaign_id`).
   * @throws {SmsProviderError} for an answer without the id; the class of its text for an answer
   * with `success: false` (`SmsQuotaError`, `SmsAuthenticationError`), the answer in its sensitive
   * params.
   */
  private _idOf(body: SmstoAnswer | undefined, key: 'message_id' | 'campaign_id'): string {
    const id = body?.[key];
    if (body?.success === true && typeof id === 'string' && id !== '') {
      return id;
    }
    const cls =
      body?.success === false ? (this._classOfAnswer(body, 0) ?? SmsProviderError) : undefined;
    throw new (cls ?? SmsProviderError)({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      $sensitive: { body },
    });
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
      // The SMS API has no templates; the text is sent as it is.
      refuse('template');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      refuse('validity');
    }
    if (wire.sendAt !== undefined && wire.to.length > SMS_SMSTO_MAX_RECIPIENTS) {
      refuse('to');
    }
  }

  /** The fields every body shares: the sender, the callback address, `bypass_optout`. */
  private _sharedOf(wire: WireSms): Record<string, unknown> {
    const { callbackUrl, bypassOptout } = this.resolved();
    const fields: Record<string, unknown> = {
      sender_id: wire.from?.value,
      callback_url: callbackUrl,
      bypass_optout: bypassOptout,
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /** The body of one recipient: `message`, `to` (E.164) and the shared fields. */
  private _bodyOf(wire: WireSms, to: string): Record<string, unknown> {
    return { message: wire.text ?? '', to, ...this._sharedOf(wire) };
  }

  /**
   * The body of a scheduled send: every recipient in `messages` (the personalized form, the one
   * SMS.to schedules), `scheduled_for` on the UTC wall clock (`YYYY-MM-DD HH:MM:SS`) with
   * `timezone: "UTC"`, so the account's time zone plays no part.
   */
  private _scheduledOf(wire: WireSms, sendAt: Date): Record<string, unknown> {
    const text = wire.text ?? '';
    return {
      messages: wire.to.map((to) => ({ message: text, to })),
      ...this._sharedOf(wire),
      scheduled_for: new Date(Math.ceil(sendAt.getTime() / 1000) * 1000)
        .toISOString()
        .slice(0, 19)
        .replace('T', ' '),
      timezone: 'UTC',
    };
  }
}
