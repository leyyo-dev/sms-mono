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
  SMS_OCTOPUSH_BASE_URL,
  SmsOctopushConfig,
  type SmsOctopushOptions,
} from './config/octopush.config.ts';

/** The setup of `SmsOctopush`: `.configure(...)`, `.attach()`. */
export class SmsOctopushSetup extends SmsSetup<SmsOctopush, SmsOctopushOptions> {}

/**
 * The most recipients of one campaign: Octopush advises 200 to 500 numbers per request and
 * answers error 474 ("between 1 and 500") above.
 */
export const SMS_OCTOPUSH_MAX_RECIPIENTS = 500;

/** The longest text: 1224 characters. */
const MAX_TEXT_LENGTH = 1224;

/** How far ahead `send_at` may be: 365 days (error 140). */
const MAX_SCHEDULE_MS = 365 * 24 * 60 * 60 * 1000;

/** A sender Octopush takes: 3 to 11 letters and digits. */
const SENDER = /^[a-zA-Z0-9]{3,11}$/;

/** The statuses of Octopush's delivery receipts of the SMS channel. */
const OCTOPUSH_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  ACK: 'sent', // acknowledged by the first carrier
  DELIVERED: 'delivered',
  READ: 'delivered',
  UNDEFINED: 'unknown',
  UNKNOWN_DELIVERY: 'unknown',
  NOT_DELIVERED: 'failed',
  NOT_DELIVERABLE: 'failed',
  TIMEOUT: 'failed',
  EXPIRED: 'expired',
  BAD_DESTINATION: 'rejected',
  UNFOUND_DESTINATION: 'rejected',
  BLACKLISTED_NUMBER: 'rejected',
  NOT_ALLOWED: 'rejected',
  ANTI_FLOODING: 'rejected',
  EMPTY_TEXT: 'rejected',
};

/** The statuses of a receipt that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/** The answer of `POST /v1/public/sms-campaign/send`: the campaign, or an error. */
interface OctopushAnswer {
  readonly sms_ticket?: unknown;
  readonly ticket_number?: unknown;
  readonly number_of_contacts?: unknown;
  readonly number_of_sms_needed?: unknown;
  readonly code?: unknown;
  readonly message?: unknown;
}

/** Octopush's return codes (`code` of an error answer). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '103': SmsInvalidNumberError, // no valid recipient
  '181': SmsInvalidNumberError, // a phone_number that is not valid
  '104': SmsQuotaError, // not enough credit
  '133': SmsQuotaError, // the daily SMS of a virtual number
  '475': SmsQuotaError, // limited after too many API errors in a row
  '2024': SmsQuotaError, // too many requests
  '106': SmsAuthenticationError, // a sender that is not valid (or not allowed for the account)
  '113': SmsAuthenticationError, // the account is not validated yet
  '136': SmsAuthenticationError, // the product is not available
  '142': SmsAuthenticationError, // the free credit pack sends only to the account's own number
  '155': SmsAuthenticationError, // the platform is not open
  '401': SmsAuthenticationError, // authentication failure
  '403': SmsAuthenticationError, // access denied
  '470': SmsAuthenticationError, // the service is not added to the account
  '1340': SmsAuthenticationError, // the sender contains a forbidden keyword
  '107': SmsRejectedError, // an empty text
  '108': SmsRejectedError, // a text that is not valid
  '121': SmsRejectedError, // the STOP mention (STOP au 30101) is missing from a marketing text
  '134': SmsRejectedError, // too many recipients
  '139': SmsRejectedError, // a purpose that is not valid
  '140': SmsRejectedError, // send_at more than 365 days ahead
  '183': SmsRejectedError, // the number of contacts out of its range
  '184': SmsRejectedError,
  '189': SmsRejectedError, // the message is too long
  '208': SmsRejectedError, // more contacts per request than the account's limit
  '212': SmsRejectedError, // a type that is not valid
  '400': SmsRejectedError, // a bad request
  '445': SmsRejectedError, // more than 100 contacts
  '474': SmsRejectedError, // the number of contacts not between 1 and 500
  '1341': SmsRejectedError, // the text contains a forbidden keyword
  '1343': SmsRejectedError, // an invalid type
  '500': SmsProviderError, // the request was not processed
};

/**
 * Octopush over its HTTP API (`POST /v1/public/sms-campaign/send`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: one campaign to every recipient, the API login and key of the
 * account in the headers `api-login` and `api-key`. `SmsOctopush.configure(SMS_OCTOPUSH_CONFIG)`
 * reads `SMS_OCTOPUSH_*`, `.configure({ login, apiKey })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * Octopush answers the ticket of the campaign and no id per recipient. Templates and a validity
 * are refused, a reference and tags dropped. Opening makes no call; `ping` reads the balance of
 * the account.
 */
export class SmsOctopush extends SmsBase<HttpClient, SmsOctopushOptions> {
  /** The setup of an Octopush connection; `main` without a name. */
  static create(name?: string): SmsOctopushSetup {
    return new SmsOctopushSetup(
      name,
      (settings, n, _library, hooks) => new SmsOctopush(n, settings, hooks),
      SmsOctopushConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsOctopushOptions, SmsOctopushOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('octopush', name, settings, undefined, hooks);
  }

  /**
   * A delivery receipt of the SMS channel (a JSON object, or a list of them; a form body for the
   * older callbacks), checked by the secret of its address (`reportSecret`, the query parameter
   * `secret`), since Octopush signs no callback. The `messageId` is `ticket_number` (the ticket of
   * the campaign, the `batchId` of a send). `delivery_date` has no time zone, so it is left out.
   * @see https://octopush-api.readme.io/reference/get_callbacks-statuses
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    return this._itemsOf(wire).flatMap((item): SmsReport[] => {
      const channel = item['channel'];
      const ticket = item['ticket_number'] ?? item['message_id'];
      if ((channel !== undefined && channel !== 'sms') || typeof ticket !== 'string') {
        return [];
      }
      const messageId = ticket.trim();
      if (messageId === '') {
        return [];
      }
      const providerStatus = typeof item['status'] === 'string' ? item['status'] : '';
      const status = OCTOPUSH_STATUSES[providerStatus] ?? 'unknown';
      const number = item['number'];
      return [
        {
          messageId,
          ...(typeof number === 'string' && number.trim() !== ''
            ? { to: this._e164Of(number.trim()) }
            : {}),
          status,
          providerStatus,
          ...(ON_THE_WAY.includes(status) || providerStatus === ''
            ? {}
            : { reason: providerStatus }),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsOctopushOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.octopush.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { login, apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!login || login.trim() === '' || !apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.octopush.missing-credentials',
        'An Octopush connection needs the API login and the API key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Octopush takes the API login and the API key of the account, shown under "API & integrations" of its back office, in the headers api-login and api-key of every call.',
          fix: 'Give SMS_OCTOPUSH_LOGIN and SMS_OCTOPUSH_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    const headers = { 'api-login': login, 'api-key': apiKey };
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'octopush',
        baseUrl: baseUrl ?? SMS_OCTOPUSH_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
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
   * Reads the SMS balance of the account (`GET /v1/public/wallet/check-balance`), which proves the
   * credentials; it sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get<OctopushAnswer | undefined>(
      'v1/public/wallet/check-balance',
      { signal, retry: false },
    );
    if (typeof body !== 'object' || this._codeOf(body) !== undefined) {
      throw this._failureOf(body, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post<OctopushAnswer | undefined>(
      'v1/public/sms-campaign/send',
      this._bodyOf(wire),
      { signal, retry: false },
    );
    const ticket = body?.ticket_number ?? body?.sms_ticket;
    if (typeof ticket !== 'string' || ticket === '') {
      throw this._failureOf(body, 'send');
    }
    const segments = this._segmentsOf(body, wire.to.length);
    return {
      batchId: ticket,
      results: wire.to.map((to) => ({
        to,
        isAccepted: true,
        ...(segments === undefined ? {} : { segments }),
      })),
    };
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

  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const code = this._codeOf(e.sensitive['body']);
    return code === undefined || CODES[code] === undefined ? undefined : code;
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
      // The SMS campaign takes a text; its personalization fields are no template.
      refuse('template');
    }
    if ((wire.text ?? '').length > MAX_TEXT_LENGTH) {
      refuse('text');
    }
    if (wire.from !== undefined && !SENDER.test(wire.from.value)) {
      // Only 3 to 11 letters and digits: no phone number, no space.
      refuse('from');
    }
    if (wire.to.length > SMS_OCTOPUSH_MAX_RECIPIENTS) {
      refuse('to');
    }
    if (wire.validityMs !== undefined) {
      // The campaign has no validity.
      refuse('validity');
    }
    if (wire.sendAt !== undefined && wire.sendAt.getTime() - Date.now() > MAX_SCHEDULE_MS) {
      refuse('send-at');
    }
  }

  /** The body of the send: one campaign to every recipient, and the given fields. */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { purpose, smsType } = this.resolved();
    const { from, sendAt } = wire;
    return {
      text: wire.text ?? '',
      recipients: wire.to.map((to) => ({ phone_number: to })),
      ...(from === undefined ? {} : { sender: from.value }),
      ...(sendAt === undefined ? {} : { send_at: sendAt.toISOString() }),
      ...(purpose === undefined ? {} : { purpose }),
      ...(smsType === undefined ? {} : { type: smsType }),
    };
  }

  /**
   * The parts of each recipient: `number_of_sms_needed` shared by `number_of_contacts` when the
   * campaign took every recipient and the parts divide evenly; else none (the base counts them).
   */
  private _segmentsOf(answer: OctopushAnswer | undefined, count: number): number | undefined {
    const contacts = Number(answer?.number_of_contacts);
    const needed = Number(answer?.number_of_sms_needed);
    if (contacts !== count || !Number.isInteger(needed) || needed <= 0) {
      return undefined;
    }
    const each = needed / contacts;
    return Number.isInteger(each) ? each : undefined;
  }

  /** The error of an answer without a ticket (also a `200`): its code first. */
  private _failureOf(answer: unknown, op: string): BaseError {
    const code = this._codeOf(answer);
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
    });
  }

  /** The `code` of an error answer (`121`), whatever form its body came in. */
  private _codeOf(answer: unknown): string | undefined {
    let value = answer;
    if (value instanceof Uint8Array) {
      value = new TextDecoder().decode(value);
    }
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        return undefined;
      }
    }
    if (typeof value !== 'object' || value === null || !('code' in value)) {
      return undefined;
    }
    const { code } = value;
    return typeof code === 'number' || (typeof code === 'string' && code !== '')
      ? String(code)
      : undefined;
  }

  /** The receipts of a callback: a JSON object or list, else the fields of a form body. */
  private _itemsOf(wire: WireReport): readonly Readonly<Record<string, unknown>>[] {
    const text = wire.body.trim();
    if (text.startsWith('[')) {
      let items: unknown;
      try {
        items = JSON.parse(text);
      } catch {
        throw this.refuseReport('a body that is no JSON');
      }
      return (Array.isArray(items) ? items : []).filter(
        (i): i is Record<string, unknown> => typeof i === 'object' && i !== null,
      );
    }
    if (text.startsWith('{')) {
      return [this.reportJsonOf(wire)];
    }
    if (text === '') {
      throw this.refuseReport('an empty body');
    }
    return [this.reportFormOf(wire)];
  }

  /** A number of a receipt in E.164: with `+`, `00` turned into it. */
  private _e164Of(number: string): string {
    if (number.startsWith('+')) {
      return number;
    }
    return number.startsWith('00') ? `+${number.slice(2)}` : `+${number}`;
  }
}
