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
  SMS_ILETIMERKEZI_BASE_URL,
  SmsIletimerkeziConfig,
  type SmsIletimerkeziOptions,
} from './config/iletimerkezi.config.ts';

/** The statuses of İleti Merkezi's webhook reports. */
const ILETIMERKEZI_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  accepted: 'sent',
  delivered: 'delivered',
  undelivered: 'failed',
};

/** The setup of `SmsIletimerkezi`: `.configure(...)`, `.attach()`. */
export class SmsIletimerkeziSetup extends SmsSetup<SmsIletimerkezi, SmsIletimerkeziOptions> {}

/** The fewest characters of an alphanumeric sender id (BTK's rule, sms-22). */
const MIN_SENDER_ID = 3;

/** The most characters of an alphanumeric sender id (BTK's rule, sms-22). */
const MAX_SENDER_ID = 11;

/** A letter: what tells a sender id from a phone number or a short code. */
const LETTER = /[A-Za-z]/;

/** A sender id that imitates a number: digits, with `O` or `I` standing in for `0` or `1`. */
const NUMBER_LIKE = /^(?=.*\d)[\dOI ]+$/;

/** The most recipients of one order. */
export const SMS_ILETIMERKEZI_MAX_RECIPIENTS = 50_000;

/** The answer of every call: `response.status` and, for a new order, `response.order.id`. */
interface IletimerkeziAnswer {
  readonly response?: {
    readonly status?: { readonly code?: unknown; readonly message?: unknown };
    readonly order?: { readonly id?: unknown };
  };
}

/** The status of a successful call. */
const OK = 200;

/** A minute, the unit of `sendDateTime`. */
const MINUTE_MS = 60_000;

/** A Turkish number in E.164. */
const TURKISH = /^\+90\d{10}$/;

/** iletiMerkezi's status codes (`response.status.code`). */
const CODES: Readonly<Partial<Record<number, SmsErrorClass>>> = {
  400: SmsRejectedError, // the request could not be read
  401: SmsAuthenticationError, // wrong key or hash, API access off, or an IP not allowed
  402: SmsQuotaError, // not enough balance
  404: SmsRejectedError, // no such method
  422: SmsRejectedError, // values failed validation
  450: SmsAuthenticationError, // the sender may not be used
  451: SmsRejectedError, // a repeated order (same sender, numbers and text shortly before)
  452: SmsInvalidNumberError, // wrong recipients
  453: SmsRejectedError, // the order is too big
  454: SmsRejectedError, // the text is empty
  457: SmsRejectedError, // the format of sendDateTime is wrong
  458: SmsRejectedError, // a wrong date range
  459: SmsAuthenticationError, // the sender is empty
  460: SmsAuthenticationError, // the sender is longer than 11 or has Turkish letters
  466: SmsInvalidNumberError, // a wrong number (another country without the abroad mode)
  467: SmsAuthenticationError, // the account's documents are missing
  468: SmsAuthenticationError, // whether to check İYS is not set
  469: SmsAuthenticationError, // the İYS list is not chosen
  470: SmsAuthenticationError, // the İYS code of the account is not set
  503: SmsUnavailableError, // out of service for a while
};

/** The wall clock of Istanbul, for `sendDateTime` (`dd/MM/yyyy HH:mm`). */
const ISTANBUL = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * iletiMerkezi over its REST API (`POST /v1/send-sms/json`), through `HttpClient` of
 * `@leyyo/http`: the API key and hash of the panel in the body (`request.authentication`).
 * `SmsIletimerkezi.configure(SMS_ILETIMERKEZI_CONFIG)` reads `SMS_ILETIMERKEZI_*`,
 * `.configure({ apiKey, apiHash })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * A message goes as one order to every recipient (`order.id`); the answer has no result per
 * recipient. Templates and validities are refused, references and tags dropped. Opening makes no
 * call; `ping` reads the balance (`POST /v1/get-balance/json`), which costs nothing.
 */
export class SmsIletimerkezi extends SmsBase<HttpClient, SmsIletimerkeziOptions> {
  /** The setup of an iletiMerkezi connection; `main` without a name. */
  static create(name?: string): SmsIletimerkeziSetup {
    return new SmsIletimerkeziSetup(
      name,
      (settings, n, _library, hooks) => new SmsIletimerkezi(n, settings, hooks),
      SmsIletimerkeziConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsIletimerkeziOptions, SmsIletimerkeziOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('iletimerkezi', name, settings, undefined, hooks);
  }
  /**
   * A webhook report (`{ "report": { id, packet_id, status, to } }`, JSON), checked by the secret
   * of its address (`reportSecret`, the query parameter `secret`), since İleti Merkezi signs none.
   * The `messageId` is `packet_id` (the order id of a send); `accepted` is `sent`, `undelivered`
   * `failed`.
   * @see https://www.toplusmsapi.com/sms/rapor/liste/webhook
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const report = this.reportJsonOf(wire)['report'];
    if (typeof report !== 'object' || report === null) {
      throw this.refuseReport('a body without a report');
    }
    const fields = report as Record<string, unknown>;
    const packet = fields['packet_id'];
    const messageId = typeof packet === 'number' ? String(packet) : packet;
    const providerStatus = typeof fields['status'] === 'string' ? fields['status'] : '';
    if (typeof messageId !== 'string' || messageId === '') {
      return [];
    }
    const to = fields['to'];
    return [
      {
        messageId,
        ...(typeof to === 'string' && to !== '' ? { to: to.startsWith('+') ? to : `+${to}` } : {}),
        status: ILETIMERKEZI_STATUSES[providerStatus] ?? 'unknown',
        providerStatus,
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsIletimerkeziOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.iletimerkezi.wrong-sender-id`, `leyyo.sms.iletimerkezi.missing-credentials`,
   * `leyyo.sms.iletimerkezi.missing-iys-list`.
   */
  protected open(): Promise<HttpClient> {
    this._checkFrom();
    const { apiKey, apiHash, isCommercial, iysList, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey.trim() === '' || apiHash.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.iletimerkezi.missing-credentials',
        'An iletiMerkezi connection needs the API key and the API hash',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'iletiMerkezi takes the API key and the API hash of its panel (Settings > Security > API Access) in the body of every call.',
          fix: 'Give SMS_ILETIMERKEZI_API_KEY and SMS_ILETIMERKEZI_API_HASH.',
        },
      );
    }
    if (isCommercial === true && iysList === undefined) {
      throw new DeveloperError(
        'leyyo.sms.iletimerkezi.missing-iys-list',
        'Commercial messages of iletiMerkezi need the İYS list',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'A commercial message is checked against the İYS consents of one list: BIREYSEL (individuals) or TACIR (merchants).',
          fix: 'Give SMS_ILETIMERKEZI_IYS_LIST=BIREYSEL or TACIR, or leave SMS_ILETIMERKEZI_IS_COMMERCIAL off for informational messages.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'iletimerkezi',
        baseUrl: baseUrl ?? SMS_ILETIMERKEZI_BASE_URL,
        // A third party: no correlation id, no baggage; the credentials go in the body.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: false,
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  /**
   * Checks the `from` of the options, when it is a sender id, against BTK's rule (sms-22).
   * @throws {DeveloperError} `leyyo.sms.iletimerkezi.wrong-sender-id`.
   */
  private _checkFrom(): void {
    const from = this.resolved().from?.trim();
    if (from === undefined || !LETTER.test(from) || !this._isSenderIdRefused(from)) {
      return;
    }
    throw new DeveloperError(
      'leyyo.sms.iletimerkezi.wrong-sender-id',
      'The from of an iletiMerkezi connection breaks the rule of BTK for sender ids',
      {
        connection: this.name,
        driver: this.tech,
        hint: "Since 2026-04-01 the sender id of an application's message in Turkey has 3 to 11 characters, no two spaces in a row, and no letters standing in for the digits of a number (O for 0, I for 1): article 7(3) of BTK's CLI rules, board decision 2025/DK-YED/398.",
        fix: 'Give SMS_ILETIMERKEZI_FROM a sender id of 3 to 11 characters registered to the account.',
      },
    );
  }

  /**
   * Whether an alphanumeric sender id breaks BTK's rule for the messages of applications
   * (article 7(3) of the CLI rules, board decision 2025/DK-YED/398, in force since 2026-04-01): 3
   * to 11 characters, no space at either end, no two spaces in a row, no letters standing in for
   * the digits of a number (`O` for `0`, `I` for `1`). The decision judges the intent of such
   * letters; only an id made of digits, `O` and `I` alone is refused here.
   * @see https://www.btk.gov.tr/kurul-kararlari (2025/DK-YED/398)
   */
  private _isSenderIdRefused(id: string): boolean {
    return (
      id.length < MIN_SENDER_ID ||
      id.length > MAX_SENDER_ID ||
      id !== id.trim() ||
      id.includes('  ') ||
      NUMBER_LIKE.test(id)
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Reads the balance, which proves the key, the hash and the API access of the panel. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.post<IletimerkeziAnswer | undefined>(
      'v1/get-balance/json',
      { request: { authentication: this._authentication() } },
      { signal, retry: false },
    );
    this._checkStatus(body, 'ping');
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const sender = this._check(wire);
    const { body } = await native.post<IletimerkeziAnswer | undefined>(
      'v1/send-sms/json',
      { request: { authentication: this._authentication(), order: this._orderOf(wire, sender) } },
      { signal, retry: false },
    );
    this._checkStatus(body, 'send');
    const id = body?.response?.order?.id;
    const batchId = typeof id === 'number' ? String(id) : id;
    if (typeof batchId !== 'string' || batchId === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return { batchId, results: wire.to.map((to) => ({ to, isAccepted: true })) };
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
    const code = this._codeOf(e.sensitive['body'] as IletimerkeziAnswer | undefined);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The `request.authentication` of every call. */
  private _authentication(): { key: string; hash: string } {
    const { apiKey, apiHash } = this.resolved();
    return { key: apiKey, hash: apiHash };
  }

  /** The `response.status.code` of an answer, a number; `undefined` without one. */
  private _codeOf(body: IletimerkeziAnswer | undefined): number | undefined {
    const code = Number(body?.response?.status?.code);
    return Number.isInteger(code) ? code : undefined;
  }

  /**
   * Fails a call whose answer came with a successful HTTP status but another status code.
   * @throws {SmsProviderError} for an unknown code; the class of a known one (`CODES`).
   */
  private _checkStatus(body: IletimerkeziAnswer | undefined, op: string): void {
    const code = this._codeOf(body);
    if (code === OK) {
      return;
    }
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    throw new cls({ connection: this.name, driver: this.tech, op, reason: String(code) });
  }

  /**
   * What the API cannot take, refused before the call; answers the `sender`.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): string {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.from?.kind === 'alphanumeric' && this._isSenderIdRefused(wire.from.value)) {
      // BTK's rule for sender ids (sms-22).
      refuse('from');
    }
    if (wire.template !== undefined) {
      refuse('template');
    }
    if (wire.to.length > SMS_ILETIMERKEZI_MAX_RECIPIENTS) {
      refuse('to');
    }
    if (wire.validityMs !== undefined) {
      // send-sms has no validity.
      refuse('validity');
    }
    // An approved sender id: at most 11 letters and digits; no phone number, no short code.
    return wire.from?.kind === 'alphanumeric' ? wire.from.value : refuse('from');
  }

  /** The `order` of `POST /v1/send-sms/json`. */
  private _orderOf(wire: WireSms, sender: string): Record<string, unknown> {
    const { isCommercial, iysList } = this.resolved();
    const isIys = isCommercial === true;
    return {
      sender,
      iys: isIys ? '1' : '0',
      ...(isIys && iysList !== undefined ? { iysList } : {}),
      ...(wire.sendAt === undefined ? {} : { sendDateTime: this._istanbul(wire.sendAt) }),
      message: {
        text: wire.text ?? '',
        // `receipents` is the API's own spelling.
        receipents: { number: wire.to.map((to) => this._numberOf(to)) },
      },
    };
  }

  /** A number as iletiMerkezi takes it: `90` and ten digits in Turkey, else E.164 with `+`. */
  private _numberOf(to: string): string {
    return TURKISH.test(to) ? to.slice(1) : to;
  }

  /**
   * A time as `sendDateTime` takes it: `dd/MM/yyyy HH:mm` on the wall clock of Istanbul, rounded up
   * to the minute, so it never falls before the time asked for.
   */
  private _istanbul(date: Date): string {
    const minute = new Date(Math.ceil(date.getTime() / MINUTE_MS) * MINUTE_MS);
    const parts: Record<string, string> = {};
    for (const part of ISTANBUL.formatToParts(minute)) {
      parts[part.type] = part.value;
    }
    const day = `${parts['day'] ?? ''}/${parts['month'] ?? ''}/${parts['year'] ?? ''}`;
    return `${day} ${parts['hour'] ?? ''}:${parts['minute'] ?? ''}`;
  }
}
