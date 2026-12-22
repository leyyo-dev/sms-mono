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
  smsSegmentTool,
  smsShiftTables,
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
import { turkishShiftTable } from '@leyyo/sms/shift/turkish';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_VERIMOR_BASE_URL,
  SmsVerimorConfig,
  type SmsVerimorDatacoding,
  type SmsVerimorOptions,
} from './config/verimor.config.ts';

/** The statuses of Verimor's delivery reports. */
const VERIMOR_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  SENDING: 'queued',
  WAITING: 'queued',
  SENT: 'sent',
  DELIVERED: 'delivered',
  NOT_DELIVERED: 'failed',
  SEND_ERROR: 'failed',
  EXPIRED: 'expired',
  REJECTED: 'rejected',
  INVALID_DESTINATION_ADDRESS: 'rejected',
  DOUBLE_SEND_ERROR: 'rejected',
  BLACKLISTED_DESTINATION_ADDRESS: 'rejected',
  NOT_ALLOWED_BY_IYS: 'rejected',
  MISSING_TARIFF: 'rejected',
  ROUTE_NOT_AVAILABLE: 'rejected',
  NETWORK_NOTCOVERED: 'rejected',
  INTERNATIONAL_DENIED: 'rejected',
};

/** The setup of `SmsVerimor`: `.configure(...)`, `.attach()`. */
export class SmsVerimorSetup extends SmsSetup<SmsVerimor, SmsVerimorOptions> {}

/** The fewest characters of an alphanumeric sender id (BTK's rule, sms-22). */
const MIN_SENDER_ID = 3;

/** The most characters of an alphanumeric sender id (BTK's rule, sms-22). */
const MAX_SENDER_ID = 11;

/** A letter: what tells a sender id from a phone number or a short code. */
const LETTER = /[A-Za-z]/;

/** A sender id that imitates a number: digits, with `O` or `I` standing in for `0` or `1`. */
const NUMBER_LIKE = /^(?=.*\d)[\dOI ]+$/;

/** The most messages of one campaign. */
export const SMS_VERIMOR_MAX_RECIPIENTS = 50_000;

/** A minute, the unit of `valid_for`. */
const MINUTE_MS = 60_000;

/** The longest `valid_for`: 48 hours. */
const MAX_VALIDITY_MS = 48 * 60 * MINUTE_MS;

/** A Turkish number in E.164. */
const TURKISH = /^\+90\d{10}$/;

/** A campaign id: the plain-text answer of a send. */
const CAMPAIGN_ID = /^\d+$/;

/** Verimor's error texts (the plain-text body of a failed send). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  INVALID_SOURCE_ADDRESS: SmsAuthenticationError, // the sender was not accepted
  NUMERIC_SOURCE_ADDRESS_NOT_ALLOWED: SmsAuthenticationError, // only alphanumeric senders by API
  MISSING_IYS_BRAND_CODE: SmsAuthenticationError, // commercial messages need the sender's brand code
  AHS_AUTHORIZATION_ERROR: SmsAuthenticationError, // Verimor has no İYS authorization
  NO_AHS_BRAND_ERROR: SmsAuthenticationError, // no brand of the tax number in İYS
  COMMERCIAL_SENDING_ERROR_UNDER_150K: SmsAuthenticationError,
  INSUFFICIENT_CREDITS: SmsQuotaError,
  MISSING_DESTINATION_ADDRESS: SmsInvalidNumberError,
  INVALID_DESTINATION_ADDRESS: SmsInvalidNumberError,
  FORBIDDEN_MESSAGE: SmsRejectedError, // forbidden words
  MUKERRER_RAPORLAMA: SmsRejectedError, // the same SMS within 24 hours
  MESSAGE_TOO_LONG: SmsRejectedError,
  MISSING_MESSAGE: SmsRejectedError,
  INVALID_PERIOD: SmsRejectedError,
  INVALID_DELIVERY_TIME: SmsRejectedError,
  INVALID_DATACODING: SmsRejectedError,
  INVALID_IYS_RECIPIENT_TYPE: SmsRejectedError,
  INVALID_UTF8: SmsRejectedError,
  INVALID_JSON: SmsRejectedError,
  MESSAGE_COUNT_LIMIT_EXCEEDED: SmsRejectedError,
};

/** The first word of an error text (`INSUFFICIENT_CREDITS`). */
const FIRST_WORD = /^[A-Z0-9_]+/;

/** The wall clock of Istanbul with its offset, for `send_at` (ISO 8601). */
const ISTANBUL = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
});

/** Decodes an answer that came as bytes (a content type that is no text). */
const DECODER = new TextDecoder();

/**
 * Verimor over its SMS API (`POST /v2/send.json`), through `HttpClient` of `@leyyo/http`: the
 * user name and API password in the JSON body. `SmsVerimor.configure(SMS_VERIMOR_CONFIG)` reads
 * `SMS_VERIMOR_*`, `.configure({ username, password })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * A message goes as one campaign to every recipient; Verimor answers its id as plain text and no
 * result per recipient. Templates are refused, tags dropped. Opening makes no call, nor does
 * `ping` (the read calls take the password in the query).
 */
export class SmsVerimor extends SmsBase<HttpClient, SmsVerimorOptions> {
  /** The provider sends Turkish letters with the Turkish single shift table (sms-11). */
  override readonly shiftTable = 'turkish' as const;
  /**
   * `*`, `-` and `.`: the characters Verimor takes in a header besides letters, digits and spaces.
   * @see https://docs.verimor.com.tr/sms/baslik
   */
  override readonly senderChars: readonly string[] = ['*', '-', '.'];

  /** The setup of a Verimor connection; `main` without a name. */
  static create(name?: string): SmsVerimorSetup {
    return new SmsVerimorSetup(
      name,
      (settings, n, _library, hooks) => new SmsVerimor(n, settings, hooks),
      SmsVerimorConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsVerimorOptions, SmsVerimorOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('verimor', name, settings, undefined, hooks);
    // The table the parts are counted with (`shiftTable`); attaching it again does nothing.
    smsShiftTables.attach(turkishShiftTable);
  }
  /**
   * A push of delivery reports (a JSON array), checked by the secret of its address
   * (`reportSecret`, the query parameter `secret`), since Verimor signs no push. The `messageId` is
   * `campaign_id` (the campaign id of a send); `gsm_error` is the reason. Its times have no
   * documented time zone, so they are left out.
   * @see https://github.com/verimor/SMS-API/blob/master/user_guide.md
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    let items: unknown;
    try {
      items = JSON.parse(wire.body);
    } catch {
      throw this.refuseReport('a body that is no JSON');
    }
    if (!Array.isArray(items)) {
      throw this.refuseReport('a body that is no list of reports');
    }
    return items.flatMap((r: unknown): SmsReport[] => {
      const item = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      const campaign = item['campaign_id'];
      const messageId = typeof campaign === 'number' ? String(campaign) : campaign;
      const providerStatus = typeof item['status'] === 'string' ? item['status'] : '';
      if (item['type'] !== 'outbound' || typeof messageId !== 'string' || messageId === '') {
        return [];
      }
      const status = VERIMOR_STATUSES[providerStatus] ?? 'unknown';
      const dest = item['dest'];
      const error = item['gsm_error'];
      const reason =
        typeof error === 'string' && error !== '' && error !== '0' ? error : providerStatus;
      return [
        {
          messageId,
          ...(typeof dest === 'string' && dest !== ''
            ? { to: dest.startsWith('+') ? dest : `+${dest}` }
            : {}),
          status,
          providerStatus,
          ...(status === 'delivered' || status === 'sent' || status === 'queued' ? {} : { reason }),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsVerimorOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.verimor.wrong-sender-id`, `leyyo.sms.verimor.missing-credentials`,
   * `leyyo.sms.verimor.missing-iys-recipient-type`.
   */
  protected open(): Promise<HttpClient> {
    this._checkFrom();
    const { username, password, isCommercial, iysRecipientType, baseUrl, callTimeoutMs } =
      this.resolved();
    if (username.trim() === '' || password === '') {
      throw new DeveloperError(
        'leyyo.sms.verimor.missing-credentials',
        'A Verimor connection needs the user name and the API password',
        {
          connection: this.name,
          driver: this.tech,
          hint: "Verimor takes the account's user name (its 12-digit number) and the API password of its online management in the body of every send.",
          fix: 'Give SMS_VERIMOR_USERNAME and SMS_VERIMOR_PASSWORD.',
        },
      );
    }
    if (isCommercial === true && iysRecipientType === undefined) {
      throw new DeveloperError(
        'leyyo.sms.verimor.missing-iys-recipient-type',
        'Commercial messages of Verimor need the İYS recipient type',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'A commercial message is checked against the İYS consents of one recipient type: BIREYSEL (individuals) or TACIR (merchants).',
          fix: 'Give SMS_VERIMOR_IYS_RECIPIENT_TYPE=BIREYSEL or TACIR, or leave SMS_VERIMOR_IS_COMMERCIAL off.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'verimor',
        baseUrl: baseUrl ?? SMS_VERIMOR_BASE_URL,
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
   * @throws {DeveloperError} `leyyo.sms.verimor.wrong-sender-id`.
   */
  private _checkFrom(): void {
    const from = this.resolved().from?.trim();
    if (from === undefined || !LETTER.test(from) || !this._isSenderIdRefused(from)) {
      return;
    }
    throw new DeveloperError(
      'leyyo.sms.verimor.wrong-sender-id',
      'The from of a Verimor connection breaks the rule of BTK for sender ids',
      {
        connection: this.name,
        driver: this.tech,
        hint: "Since 2026-04-01 the sender id of an application's message in Turkey has 3 to 11 characters, no two spaces in a row, and no letters standing in for the digits of a number (O for 0, I for 1): article 7(3) of BTK's CLI rules, board decision 2025/DK-YED/398.",
        fix: 'Give SMS_VERIMOR_FROM a sender id of 3 to 11 characters registered to the account.',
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

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post('v2/send.json', this._bodyOf(wire), {
      headers: { Accept: '*/*' },
      signal,
      retry: false,
    });
    const batchId = this._textOf(body);
    if (batchId === undefined || !CAMPAIGN_ID.test(batchId)) {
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
    const word = FIRST_WORD.exec(this._textOf(e.sensitive['body']) ?? '')?.[0];
    const byText = word === undefined ? undefined : CODES[word];
    if (byText !== undefined) {
      return byText;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** A plain-text answer, trimmed, whatever its content type made of it; `undefined` for none. */
  private _textOf(body: unknown): string | undefined {
    if (typeof body === 'string') {
      return body.trim();
    }
    if (typeof body === 'number') {
      return String(body);
    }
    return body instanceof Uint8Array ? DECODER.decode(body).trim() : undefined;
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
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
    if (wire.from !== undefined && wire.from.kind !== 'alphanumeric') {
      // Numeric senders are not allowed through the API (NUMERIC_SOURCE_ADDRESS_NOT_ALLOWED).
      refuse('from');
    }
    if (wire.to.length > SMS_VERIMOR_MAX_RECIPIENTS) {
      refuse('to');
    }
    if (wire.validityMs !== undefined && wire.validityMs > MAX_VALIDITY_MS) {
      refuse('validity');
    }
  }

  /** The body of `POST /v2/send.json`: one message to every recipient. */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { username, password, isCommercial, iysRecipientType } = this.resolved();
    const isAbroad = wire.to.some((to) => !TURKISH.test(to));
    const text = wire.text ?? '';
    const datacoding = this._datacodingOf(text, isAbroad);
    const { from, validityMs, sendAt, reference } = wire;
    return {
      username,
      password,
      ...(from === undefined ? {} : { source_addr: from.value }),
      ...(validityMs === undefined ? {} : { valid_for: this._validFor(validityMs) }),
      ...(sendAt === undefined ? {} : { send_at: this._istanbul(sendAt) }),
      ...(reference === undefined ? {} : { custom_id: reference }),
      ...(datacoding === undefined ? {} : { datacoding }),
      ...(isCommercial === true
        ? { is_commercial: true, iys_recipient_type: iysRecipientType }
        : {}),
      messages: [{ msg: text, dest: wire.to.map((to) => this._numberOf(to)).join(',') }],
    };
  }

  /**
   * The `datacoding` of a text: the options', else none for a message with a recipient abroad
   * (Verimor's rule), else `0` for GSM-7, `1` when only the Turkish letters are outside GSM-7, `2`
   * otherwise.
   */
  private _datacodingOf(text: string, isAbroad: boolean): SmsVerimorDatacoding | undefined {
    const forced = this.resolved().datacoding;
    if (forced !== undefined || isAbroad) {
      return forced;
    }
    if (smsSegmentTool.of(text).encoding === 'gsm-7') {
      return '0';
    }
    return smsSegmentTool.of(text, { shift: 'turkish' }).encoding === 'gsm-7' ? '1' : '2';
  }

  /** A number as Verimor takes it: `90` and ten digits in Turkey, `00` and the number abroad. */
  private _numberOf(to: string): string {
    return TURKISH.test(to) ? to.slice(1) : `00${to.slice(1)}`;
  }

  /** `valid_for`: hours and minutes (`H:MM`), rounded up to the minute, at least one. */
  private _validFor(validityMs: number): string {
    const minutes = Math.max(Math.ceil(validityMs / MINUTE_MS), 1);
    return `${String(Math.floor(minutes / 60))}:${String(minutes % 60).padStart(2, '0')}`;
  }

  /** A time in ISO 8601 on the wall clock of Istanbul with its offset (`+03:00`). */
  private _istanbul(date: Date): string {
    const parts: Record<string, string> = {};
    for (const part of ISTANBUL.formatToParts(date)) {
      parts[part.type] = part.value;
    }
    const zone = parts['timeZoneName'] ?? 'GMT';
    const offset = zone === 'GMT' ? '+00:00' : zone.slice(3);
    const day = `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}`;
    const time = `${parts['hour'] ?? ''}:${parts['minute'] ?? ''}:${parts['second'] ?? ''}`;
    return `${day}T${time}${offset}`;
  }
}
