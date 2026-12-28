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
  smsSegmentTool,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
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
  SMS_PRIMOTEXTO_BASE_URL,
  SmsPrimotextoConfig,
  type SmsPrimotextoOptions,
} from './config/primotexto.config.ts';

/** The setup of `SmsPrimotexto`: `.configure(...)`, `.attach()`. */
export class SmsPrimotextoSetup extends SmsSetup<SmsPrimotexto, SmsPrimotextoOptions> {}

/** A sender Primotexto takes: 3 to 11 letters and digits; the base asks for a letter. */
const SENDER = /^[a-zA-Z0-9]{3,11}$/;

/**
 * The events of a webhook that say where a message stands. The others (`reply`, `opened`,
 * `unsubscribed`) are what the recipient did with it.
 */
const PRIMOTEXTO_STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  submitted: 'sent', // sent, not acknowledged by the operator yet
  sent: 'sent', // acknowledged by the operator
  delivered: 'delivered',
  bounced: 'failed', // a number that is not assigned
  error: 'failed', // the message did not arrive
};

/** The events that tell nothing about the delivery; they answer no report. */
const OTHER_EVENTS: ReadonlySet<string> = new Set(['opened', 'reply', 'unsubscribed']);

/** The classes of Primotexto's error codes a send or the ping may get. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '10': SmsInvalidNumberError, // no phone number
  '11': SmsInvalidNumberError, // the syntax of the number
  '12': SmsRejectedError, // blacklisted: the recipient unsubscribed
  '13': SmsInvalidNumberError, // blacklisted: a number that bounced for the account
  '14': SmsInvalidNumberError, // blacklisted: a number that bounced for everyone
  '19': SmsInvalidNumberError, // a fixed line
  '20': SmsRejectedError, // characters of the sender
  '21': SmsRejectedError, // the sender is too short
  '22': SmsRejectedError, // the sender is too long
  '23': SmsRejectedError, // a sender of digits only
  '30': SmsRejectedError, // no text
  '31': SmsRejectedError, // characters of the text
  '32': SmsRejectedError, // the text is too long
  '40': SmsRejectedError, // the campaign name
  '41': SmsRejectedError, // the send time
  '44': SmsQuotaError, // the limit of the free mode
  '45': SmsRejectedError, // the campaign tag (`category`)
  '61': SmsRejectedError, // the form of the date
  '62': SmsRejectedError, // the scheduled date
  '70': SmsAuthenticationError, // the API is off for the account
  '71': SmsQuotaError, // not enough credits
  '72': SmsAuthenticationError, // the API key
  '73': SmsRejectedError, // the JSON
  '76': SmsQuotaError, // the quota
  '90': SmsRejectedError, // the country of the number is not supported
  '91': SmsRejectedError, // a foreign number without the international mode
  '92': SmsAuthenticationError, // the account is blocked
  '93': SmsAuthenticationError, // the user is not found
};

/**
 * Primotexto (France) over its REST API v2 (`POST /v2/notification/messages/send`), through
 * `HttpClient` of `@leyyo/http`, without an SDK: one JSON request per recipient, the API key of the
 * account in the header `X-Primotexto-ApiKey`. `SmsPrimotexto.configure(SMS_PRIMOTEXTO_CONFIG)`
 * reads `SMS_PRIMOTEXTO_*`, `.configure({ apiKey })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Primotexto sends GSM-7 only and replaces any other character, so such a text is refused unless
 * `shouldReplaceChars` is on. Templates and validities are refused, a reference and tags dropped.
 * Opening makes no call; `ping` reads the statistics of the account.
 */
export class SmsPrimotexto extends SmsBase<HttpClient, SmsPrimotextoOptions> {
  /** The setup of a Primotexto connection; `main` without a name. */
  static create(name?: string): SmsPrimotextoSetup {
    return new SmsPrimotextoSetup(
      name,
      (settings, n, _library, hooks) => new SmsPrimotexto(n, settings, hooks),
      SmsPrimotextoConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsPrimotextoOptions, SmsPrimotextoOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('primotexto', name, settings, undefined, hooks);
  }

  /**
   * An event of a webhook (a JSON object), checked by the secret of its address (`reportSecret`,
   * the query parameter `secret`), since Primotexto signs no webhook. The `messageId` is
   * `snapshotId`; a reply, an opened link and an unsubscription answer no report.
   * @see https://www.primotexto.com/api/compte/webhooks
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const event = this.reportJsonOf(wire);
    const messageId = this._textOf(event['snapshotId']);
    const providerStatus = this._textOf(event['event']) ?? '';
    if (messageId === undefined || OTHER_EVENTS.has(providerStatus)) {
      return [];
    }
    const status = PRIMOTEXTO_STATUSES[providerStatus] ?? 'unknown';
    const to = this._identifierOf(event['contact']);
    const at = this._isoOf(event['eventDate']);
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to }),
        status,
        providerStatus,
        ...(status === 'sent' || status === 'delivered' || providerStatus === ''
          ? {}
          : { reason: providerStatus }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsPrimotextoOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.primotexto.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.primotexto.missing-credentials',
        'A Primotexto connection needs the API key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Primotexto takes the API key of the account in the header X-Primotexto-ApiKey of every call; it is generated in the Primotexto interface.',
          fix: 'Give SMS_PRIMOTEXTO_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    const headers = { 'x-primotexto-apikey': apiKey.trim() };
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'primotexto',
        baseUrl: baseUrl ?? SMS_PRIMOTEXTO_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => headers,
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
   * Reads the statistics of the account (`GET /v2/account/stats`), which proves the API key; it
   * sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('v2/account/stats', { signal, retry: false });
    const answer = this._objectOf(body);
    if (answer === undefined || this._codeOf(answer) !== undefined) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    this._check(wire);
    const { messageType = 'notification' } = this.resolved();
    const segments = this._segmentsOf(wire);
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post(
        `v2/${messageType}/messages/send`,
        this._bodyOf(wire, to),
        { signal: each, retry: false },
      );
      const answer = this._objectOf(body);
      const messageId = this._textOf(answer?.['snapshotId']);
      if (messageId === undefined) {
        throw this._failureOf(answer, 'send');
      }
      return { to, isAccepted: true, messageId, ...(segments === undefined ? {} : { segments }) };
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
    const byCode = CODES[this._codeOf(this._objectOf(e.sensitive['body'])) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** Primotexto's error code (`12`), when the answer has one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(this._objectOf(e.sensitive['body'])) : undefined;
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
      // A message is a text.
      refuse('template');
    }
    if (wire.counted?.encoding === 'ucs-2' && this.resolved().shouldReplaceChars !== true) {
      // Primotexto would send other characters than the ones given.
      refuse('text');
    }
    if (wire.from !== undefined && !SENDER.test(wire.from.value)) {
      refuse('from');
    }
    if (wire.from?.kind === 'short-code') {
      // Digits only (code 23).
      refuse('from');
    }
    if (wire.validityMs !== undefined) {
      // The API has no validity.
      refuse('validity');
    }
  }

  /** The body of a send to one recipient; without a sender Primotexto uses a short code. */
  private _bodyOf(wire: WireSms, to: string): Record<string, unknown> {
    const { campaignName, category } = this.resolved();
    const { from, sendAt } = wire;
    return {
      number: to,
      message: wire.text ?? '',
      ...(from === undefined ? {} : { sender: from.value }),
      ...(campaignName === undefined ? {} : { campaignName }),
      ...(category === undefined ? {} : { category }),
      // Epoch milliseconds, as a `Date` holds them.
      ...(sendAt === undefined ? {} : { date: sendAt.getTime() }),
    };
  }

  /**
   * The parts of a text whose characters Primotexto replaces, one for one: it goes as GSM-7, not
   * as the UCS-2 the base counted. None for a text that goes as it is (the base counts it).
   */
  private _segmentsOf(wire: WireSms): number | undefined {
    if (wire.counted?.encoding !== 'ucs-2') {
      return undefined;
    }
    const replaced = Array.from(wire.text ?? '', (c) =>
      smsSegmentTool.of(c).encoding === 'gsm-7' ? c : '?',
    ).join('');
    return smsSegmentTool.of(replaced).segments;
  }

  /**
   * The error of an answer without an id (with a `200`): the class of its code, else
   * `SmsProviderError`, since the message may have gone.
   */
  private _failureOf(answer: Readonly<Record<string, unknown>> | undefined, op: string): BaseError {
    const code = this._codeOf(answer);
    const cls = CODES[code ?? ''] ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
    });
  }

  /** The `code` of an error answer, as text; only a number above 0 is one. */
  private _codeOf(answer: Readonly<Record<string, unknown>> | undefined): string | undefined {
    const code = this._textOf(answer?.['code']);
    return code !== undefined && /^[1-9]\d{0,3}$/.test(code) ? code : undefined;
  }

  /** An answer as an object, whatever content type it came with. */
  private _objectOf(body: unknown): Readonly<Record<string, unknown>> | undefined {
    let value = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : undefined;
  }

  /** The number of an event's `contact`, when it is in E.164. */
  private _identifierOf(contact: unknown): string | undefined {
    const number = this._textOf(this._objectOf(contact)?.['identifier']);
    return number !== undefined && /^\+\d+$/.test(number) ? number : undefined;
  }

  /** The ISO time in UTC of an event's time in epoch milliseconds. */
  private _isoOf(value: unknown): string | undefined {
    const time = typeof value === 'number' ? new Date(value) : undefined;
    return time === undefined || Number.isNaN(time.getTime()) ? undefined : time.toISOString();
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }
}
