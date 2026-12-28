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
  SMS_CLICKATELL_BASE_URL,
  SmsClickatellConfig,
  type SmsClickatellOptions,
} from './config/clickatell.config.ts';

/** The setup of `SmsClickatell`: `.configure(...)`, `.attach()`. */
export class SmsClickatellSetup extends SmsSetup<SmsClickatell, SmsClickatellOptions> {}

/** The most messages of one request (`messages` of `POST /v1/message`), one per recipient. */
export const SMS_CLICKATELL_MAX_RECIPIENTS = 100;

/** A minute, the unit of `validityPeriod`. */
const MINUTE_MS = 60_000;

/** The error object of Clickatell's answer: its code and text. */
interface ClickatellError {
  readonly code?: unknown;
  readonly description?: unknown;
}

/** One message of Clickatell's answer: its recipient, id and whether it passed. */
interface ClickatellMessage {
  readonly apiMessageId?: unknown;
  readonly accepted?: unknown;
  readonly to?: unknown;
  readonly error?: ClickatellError | null;
}

/** The answer of `POST /v1/message`. */
interface ClickatellAnswer {
  readonly messages?: readonly ClickatellMessage[];
  readonly error?: ClickatellError | null;
}

/**
 * Clickatell's error codes (the `code` of the answer's `error`, global or of a message), which say
 * more than the status.
 * @see https://help.clickatell.com/developers-documentation/channels/whatsapp-and-sms-one-api/status-codes-and-errors
 */
const CODES: Readonly<Record<number, SmsErrorClass>> = {
  1: SmsAuthenticationError, // invalid or missing integration API key
  2: SmsAuthenticationError, // the account is not active
  3: SmsAuthenticationError, // the integration is not active
  7: SmsAuthenticationError, // the IP address is not approved in the account
  18: SmsProviderError, // internal error
  19: SmsUnavailableError, // internal error, please retry
  20: SmsQuotaError, // insufficient account balance
  21: SmsRejectedError, // the payload is malformed
  22: SmsRejectedError, // too many messages in one request
  23: SmsRejectedError, // an invalid or missing parameter
  24: SmsRejectedError, // the content is too large
  25: SmsInvalidNumberError, // an invalid recipient address
  26: SmsRejectedError, // the recipient opted out
  27: SmsInvalidNumberError, // the recipient is not available on the channel
  28: SmsAuthenticationError, // a sandbox account's number that is no test phone
  38: SmsAuthenticationError, // the channel or feature is not active on the integration
  39: SmsAuthenticationError, // the channel is not available on the integration
  40: SmsRejectedError, // the character set is not supported
  43: SmsQuotaError, // the rate limit
  44: SmsAuthenticationError, // the from number is suspended
  45: SmsAuthenticationError, // the from number is not of the integration
  46: SmsAuthenticationError, // the demo access expired
  100: SmsRejectedError, // too many message parts
  101: SmsRejectedError, // the destination takes no two-way messages
  110: SmsAuthenticationError, // the USA needs a two-way integration
  111: SmsAuthenticationError, // the USA needs STOP/SUBSCRIBE on the integration
};

/**
 * The statuses of Clickatell's status callbacks (`messageStatusUpdate`): the successful flow, and
 * the errors of every channel and of SMS.
 */
const CLICKATELL_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  UNKNOWN: 'unknown',
  QUEUED: 'queued',
  SCHEDULED: 'queued',
  SENT_TO_SUPPLIER: 'sent',
  DEVICE_ACK: 'delivered',
  READ: 'delivered',
  EXPIRED: 'expired',
  DELIVERY_FAILURE: 'failed',
  ROUTING_ERROR: 'failed',
  RECIPIENT_DOES_NOT_EXIST: 'failed',
  STOPPED_BY_USER: 'rejected',
  STOPPED_BY_ADMIN: 'rejected',
  EMULATED: 'rejected',
  INSUFFICIENT_ACCOUNT_BALANCE: 'rejected',
  VOLUME_LIMIT: 'rejected',
  VOLUME_LIMIT_DAILY: 'rejected',
  VOLUME_LIMIT_MONTHLY: 'rejected',
  STOP_MARKETING_MESSAGES: 'rejected',
  EXCESSIVE_MESSAGES_TO_RECIPIENT: 'rejected',
  EXCESSIVE_MESSAGES_SENT_TO_RECIPIENT: 'rejected',
};

/** The report statuses that carry no reason. */
const FINE: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/**
 * Clickatell over its One API (`POST /v1/message`), through `HttpClient` of `@leyyo/http`,
 * without the SDK: one message per recipient in one request (at most 100), authenticated with the
 * integration's API key as it is in `Authorization` (the client's `signer`).
 * `SmsClickatell.configure(SMS_CLICKATELL_CONFIG)` reads `SMS_CLICKATELL_*`,
 * `.configure({ apiKey })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`).
 *
 * Clickatell answers an id per recipient and whether it passed; a recipient it rejects is a
 * refused result. Templates and alphanumeric senders are refused, tags dropped. Opening makes no
 * call; `ping` reads the balance (`GET /v1/balance`).
 */
export class SmsClickatell extends SmsBase<HttpClient, SmsClickatellOptions> {
  /** The setup of a Clickatell connection; `main` without a name. */
  static create(name?: string): SmsClickatellSetup {
    return new SmsClickatellSetup(
      name,
      (settings, n, _library, hooks) => new SmsClickatell(n, settings, hooks),
      SmsClickatellConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsClickatellOptions, SmsClickatellOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('clickatell', name, settings, undefined, hooks);
  }

  /**
   * A status callback of the One API (`{ integrationId, integrationName, event }`, JSON): checked
   * by the secret of its address (`reportSecret`, the query parameter `secret`), since Clickatell
   * signs no callback. Every `event.messageStatusUpdate` of the SMS channel is a report; its
   * `messageId` is the `apiMessageId` of the send. The callback carries no number.
   * @see https://help.clickatell.com/developers-api-reference/reference/one-api-client-callbacks
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const event = this.reportJsonOf(wire)['event'];
    if (typeof event !== 'object' || event === null) {
      throw this.refuseReport('a body without event');
    }
    const updates = (event as Record<string, unknown>)['messageStatusUpdate'];
    if (!Array.isArray(updates)) {
      // Another event (a fallback, typing): no delivery report.
      return [];
    }
    return updates.flatMap((u: unknown): SmsReport[] => {
      const item = (typeof u === 'object' && u !== null ? u : {}) as Record<string, unknown>;
      const messageId = item['messageId'];
      const channel = item['channel'];
      if (typeof messageId !== 'string' || messageId === '') {
        return [];
      }
      if (channel !== undefined && channel !== 'sms') {
        return [];
      }
      const providerStatus = typeof item['status'] === 'string' ? item['status'] : '';
      const status = CLICKATELL_STATUSES[providerStatus] ?? 'unknown';
      const timestamp = item['timestamp'];
      const at = typeof timestamp === 'number' ? new Date(timestamp) : undefined;
      return [
        {
          messageId,
          status,
          providerStatus,
          ...(FINE.includes(status) || providerStatus === '' ? {} : { reason: providerStatus }),
          ...(at === undefined || Number.isNaN(at.getTime()) ? {} : { at: at.toISOString() }),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsClickatellOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.clickatell.missing-api-key`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.clickatell.missing-api-key',
        'A Clickatell connection needs the API key of a One API integration',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Clickatell takes the API key of an integration in the Authorization header of every request; the key is shown in the integration settings of the Clickatell portal.',
          fix: 'Give SMS_CLICKATELL_API_KEY (the API key of a One API integration with the SMS channel).',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'clickatell',
        baseUrl: baseUrl ?? SMS_CLICKATELL_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        // The key as it is, without a scheme.
        signer: () => ({ authorization: apiKey }),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /**
   * Reads the balance (`GET /v1/balance`), a call that sends nothing.
   * @throws {SmsProviderError} for an answer without a balance.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get<{ balance?: unknown } | undefined>('v1/balance', {
      signal,
      retry: false,
    });
    if (typeof body?.balance !== 'number') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'ping' });
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post<ClickatellAnswer | undefined>(
      'v1/message',
      { messages: wire.to.map((to) => this._messageOf(wire, to)) },
      { signal, retry: false },
    );
    const answered = body?.messages;
    if (!(answered instanceof Array)) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const results = wire.to.map((to, i) => this._resultOf(to, this._answerFor(answered, to, i)));
    if (results.every((r) => !r.isAccepted)) {
      // Every recipient rejected: the class of the first one's code.
      const reason = results[0]?.reason;
      const cls = (reason === undefined ? undefined : CODES[Number(reason)]) ?? SmsRejectedError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason });
    }
    return { results };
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

  /** Clickatell's error code of a failed call (`1`, `25`), the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const code = this._codeOf(e.sensitive['body']);
    return code === undefined ? undefined : String(code);
  }

  /**
   * What the One API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The One API's templates are WhatsApp's; an SMS is a text.
      refuse('template');
    }
    if (wire.from?.kind === 'alphanumeric') {
      // `from` is a two-way number of the integration; a sender id is set on the integration.
      refuse('from');
    }
    if (wire.to.length > SMS_CLICKATELL_MAX_RECIPIENTS) {
      refuse('to');
    }
  }

  /** The message of one recipient: the text, the sender, the reference, the time and validity. */
  private _messageOf(wire: WireSms, to: string): Record<string, unknown> {
    const { from, reference, sendAt, validityMs } = wire;
    return {
      channel: 'sms',
      to: this._numberOf(to),
      content: wire.text ?? '',
      ...(from === undefined ? {} : { from: this._numberOf(from.value) }),
      ...(reference === undefined ? {} : { clientMessageId: reference }),
      // `yyyy-MM-ddTHH:mm:ssXXX`: whole seconds, `Z` for UTC.
      ...(sendAt === undefined
        ? {}
        : {
            scheduledDeliveryTime: new Date(Math.ceil(sendAt.getTime() / 1000) * 1000)
              .toISOString()
              .replace(/\.\d{3}Z$/, 'Z'),
          }),
      // Minutes, rounded up, at least one.
      ...(validityMs === undefined
        ? {}
        : { validityPeriod: Math.max(Math.ceil(validityMs / MINUTE_MS), 1) }),
    };
  }

  /** The answered message of a recipient: by its number, else at its position. */
  private _answerFor(
    answered: readonly ClickatellMessage[],
    to: string,
    index: number,
  ): ClickatellMessage | undefined {
    const number = this._numberOf(to);
    return answered.find((m) => m.to === number) ?? answered[index];
  }

  /**
   * The result of one recipient: refused when Clickatell did not accept it, with its error code
   * as `reason`, else its id.
   */
  private _resultOf(to: string, message: ClickatellMessage | undefined): SmsRecipientResult {
    if (message?.accepted !== true) {
      const code = message?.error?.code;
      return {
        to,
        isAccepted: false,
        reason: typeof code === 'number' ? String(code) : 'REJECTED',
      };
    }
    const id = message.apiMessageId;
    return {
      to,
      isAccepted: true,
      ...(typeof id === 'string' && id !== '' ? { messageId: id } : {}),
    };
  }

  /** The error code of an answer: its global `error`, else the first message's. */
  private _codeOf(answer: unknown): number | undefined {
    if (typeof answer !== 'object' || answer === null) {
      return undefined;
    }
    const { error, messages } = answer as ClickatellAnswer;
    const global = error?.code;
    if (typeof global === 'number') {
      return global;
    }
    const list: readonly (ClickatellMessage | null)[] = Array.isArray(messages) ? messages : [];
    const first = list.find((m) => typeof m?.error?.code === 'number');
    const code = first?.error?.code;
    return typeof code === 'number' ? code : undefined;
  }

  /** A number as Clickatell takes it: international, without `+`. */
  private _numberOf(value: string): string {
    return value.startsWith('+') ? value.slice(1) : value;
  }
}
