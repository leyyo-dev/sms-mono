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
import {
  SMS_SMSFACTOR_BASE_URL,
  SmsSmsfactorConfig,
  type SmsSmsfactorOptions,
} from './config/smsfactor.config.ts';

/** The setup of `SmsSmsfactor`: `.configure(...)`, `.attach()`. */
export class SmsSmsfactorSetup extends SmsSetup<SmsSmsfactor, SmsSmsfactorOptions> {}

/** SMSFactor's answer of `POST /send` and `GET /credits` (JSON; numbers may come as text). */
interface SmsfactorAnswer {
  readonly status?: unknown;
  readonly message?: unknown;
  readonly ticket?: unknown;
  readonly sent?: unknown;
  readonly [filter: string]: unknown;
}

/** The `status` of an answer that took the message. */
const OK = 1;

/** The `status` of a campaign under moderation: it is still sent, so it is taken. */
const MODERATED = -8;

/** SMSFactor's `status` codes of a failed call. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '-1': SmsAuthenticationError, // the token was refused
  '-2': SmsRejectedError, // an XML error
  '-3': SmsQuotaError, // not enough credits
  '-4': SmsRejectedError, // a wrong scheduled date
  '-5': SmsRejectedError, // a resource not found
  '-6': SmsRejectedError, // a JSON error
  '-7': SmsRejectedError, // a data error
  '-99': SmsProviderError, // an unknown error
};

/**
 * The counters of an answer that say why a number was filtered out, and the class of each; the
 * name of the counter is the `reason`.
 */
const FILTERS: readonly (readonly [string, SmsErrorClass])[] = [
  ['invalid', SmsInvalidNumberError], // an invalid number
  ['npai', SmsInvalidNumberError], // a number known not to receive SMS
  ['blacklisted', SmsRejectedError], // the recipient is on the account's blacklist
  ['duplicated', SmsRejectedError], // the same number twice
  ['not_allowed', SmsAuthenticationError], // a country the account may not send to
  ['flood', SmsQuotaError], // the anti-flood filter: too many to the number in an hour
  ['country_limit', SmsQuotaError], // the monthly limit of the country
];

/** The statuses of SMSFactor's delivery reports, by code: their name and their group. */
const REPORT_STATUSES: Readonly<Record<string, readonly [string, SmsReportStatus]>> = {
  '0': ['NOT_SENT', 'queued'],
  '1': ['SENT', 'sent'],
  '2': ['NOT_DELIVERED', 'failed'],
  '3': ['DELIVERED', 'delivered'],
  '4': ['NOT_ALLOWED', 'rejected'],
  '5': ['INVALID_DESTINATION', 'rejected'],
  '6': ['INVALID_SENDER', 'rejected'],
  '7': ['ROUTE_NOT_AVAILABLE', 'rejected'],
  '9': ['REJECTED', 'rejected'],
  '11': ['NETWORK_ERROR', 'failed'],
  '12': ['EXPIRED', 'expired'],
};

/** The wall clock of Paris, for `delay` (`Y-m-d H:i:s`, Europe/Paris). */
const PARIS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * SMSFactor over its SMS API (`POST /send`, JSON), through `HttpClient` of `@leyyo/http`, without
 * the SDK: the API token as `Authorization: Bearer <token>`.
 * `SmsSmsfactor.configure(SMS_SMSFACTOR_CONFIG)` reads `SMS_SMSFACTOR_*`,
 * `.configure({ token })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`).
 *
 * The answer counts the numbers it filtered out but does not name them, so every recipient goes
 * as a campaign of its own (`deliverEach`); its ticket is the recipient's `messageId`. Templates
 * and validities are refused, tags dropped. Opening makes no call; `ping` reads the credits.
 */
export class SmsSmsfactor extends SmsBase<HttpClient, SmsSmsfactorOptions> {
  /** The setup of an SMSFactor connection; `main` without a name. */
  static create(name?: string): SmsSmsfactorSetup {
    return new SmsSmsfactorSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsfactor(n, settings, hooks),
      SmsSmsfactorConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmsfactorOptions, SmsSmsfactorOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsfactor', name, settings, undefined, hooks);
  }

  /**
   * A delivery report of the DLR webhook (one JSON object; a list of them is read too), checked by
   * the secret of its address (`reportSecret`, the query parameter `secret`), since SMSFactor
   * signs no report. The `messageId` is `campaign_id`, the ticket of the send.
   * @see https://dev.smsfactor.com/en/api/sms/webhook/delivery-report
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    let parsed: unknown;
    try {
      parsed = JSON.parse(wire.body);
    } catch {
      throw this.refuseReport('a body that is no JSON');
    }
    if (typeof parsed !== 'object' || parsed === null) {
      throw this.refuseReport('a body that is no report');
    }
    const items: readonly unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    return items.flatMap((r: unknown): SmsReport[] => {
      const item = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      const messageId = this._textOf(item['campaign_id']);
      const code = this._textOf(item['status']);
      if (messageId === undefined || code === undefined) {
        return [];
      }
      const [providerStatus, status] = REPORT_STATUSES[code] ?? [code, 'unknown'];
      const destination = this._textOf(item['destination']);
      const date = typeof item['date'] === 'string' ? new Date(item['date']) : undefined;
      return [
        {
          messageId,
          ...(destination === undefined
            ? {}
            : { to: destination.startsWith('+') ? destination : `+${destination}` }),
          status,
          providerStatus,
          ...(status === 'failed' || status === 'rejected' || status === 'expired'
            ? { reason: providerStatus }
            : {}),
          ...(date === undefined || Number.isNaN(date.getTime()) ? {} : { at: date.toISOString() }),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmsfactorOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsfactor.missing-token`.
   */
  protected open(): Promise<HttpClient> {
    const { token, baseUrl, callTimeoutMs } = this.resolved();
    if (token.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smsfactor.missing-token',
        'An SMSFactor connection needs an API token',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMSFactor authenticates every call with an API token of the account, sent as a Bearer token.',
          fix: 'Create a token in the web interface (Developers, API tokens) and give SMS_SMSFACTOR_TOKEN.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsfactor',
        baseUrl: baseUrl ?? SMS_SMSFACTOR_BASE_URL,
        // A third party: no correlation id, no baggage; only its own token.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider: () => Promise.resolve(token),
        // XML without it.
        headers: { Accept: 'application/json' },
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** `GET /credits`: free, and it proves the token. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get<SmsfactorAnswer | undefined>('credits', {
      signal,
      retry: false,
    });
    const status = Number(body?.status);
    if (status !== OK) {
      throw this._failureOf(body, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    // The answer counts filtered numbers without naming them: one campaign per recipient.
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const { body } = await native.post<SmsfactorAnswer | undefined>(
        'send',
        this._bodyOf(wire, to),
        { signal: each, retry: false },
      );
      return this._resultOf(to, body);
    });
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._statusOf(e.sensitive['body']) : undefined;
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
    const code = this._statusOf(e.sensitive['body']);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      refuse('template');
    }
    if (wire.from !== undefined && wire.from.kind !== 'alphanumeric') {
      // `sender` is a sender name: up to 11 letters and digits.
      refuse('from');
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      refuse('validity');
    }
  }

  /** The body of `POST /send`: one message to one recipient. */
  private _bodyOf(wire: WireSms, to: string): Record<string, unknown> {
    const { pushType } = this.resolved();
    const { from, sendAt, reference, counted } = wire;
    return {
      sms: {
        message: {
          text: wire.text ?? '',
          ...(pushType === undefined ? {} : { pushtype: pushType }),
          ...(from === undefined ? {} : { sender: from.value }),
          ...(sendAt === undefined ? {} : { delay: this._paris(sendAt) }),
          // Without it, characters outside GSM-7 are not sent as they are.
          ...(counted?.encoding === 'ucs-2' ? { unicode: 1 } : {}),
        },
        recipients: {
          gsm: [
            { ...(reference === undefined ? {} : { gsmsmsid: reference }), value: to.slice(1) },
          ],
        },
      },
    };
  }

  /**
   * The result of one recipient from a `200` answer: its ticket for `status` 1 (and -8, a
   * campaign under moderation, which is still sent); else the class of the `status`, or of the
   * counter that filtered the number out.
   * @throws {SmsInvalidNumberError} and the other classes, with the code or counter as `reason`.
   */
  private _resultOf(to: string, answer: SmsfactorAnswer | undefined): SmsRecipientResult {
    const status = Number(answer?.status);
    if (status !== OK && status !== MODERATED) {
      throw this._failureOf(answer, 'send');
    }
    if (answer !== undefined && Number(answer.sent) === 0) {
      const [reason, cls] = FILTERS.find(([name]) => Number(answer[name]) > 0) ?? [
        'not-sent',
        SmsRejectedError,
      ];
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason });
    }
    const ticket = this._textOf(answer?.ticket);
    return { to, isAccepted: true, ...(ticket === undefined ? {} : { messageId: ticket }) };
  }

  /** The error of an answer whose `status` is no success: by its code, else a provider error. */
  private _failureOf(answer: unknown, op: string): BaseError {
    const code = this._statusOf(answer);
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
    });
  }

  /** The `status` of an answer as text (`-3`); `undefined` for none. */
  private _statusOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null || !('status' in answer)) {
      return undefined;
    }
    return this._textOf(answer.status);
  }

  /** A string or a number as non-empty text; `undefined` for anything else. */
  private _textOf(value: unknown): string | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  }

  /** A time as `Y-m-d H:i:s` on the wall clock of Paris. */
  private _paris(date: Date): string {
    const parts: Record<string, string> = {};
    for (const part of PARIS.formatToParts(date)) {
      parts[part.type] = part.value;
    }
    const day = `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}`;
    return `${day} ${parts['hour'] ?? ''}:${parts['minute'] ?? ''}:${parts['second'] ?? ''}`;
  }
}
