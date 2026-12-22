import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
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
  SMS_MUTLUCELL_BASE_URL,
  SmsMutlucellConfig,
  type SmsMutlucellCharset,
  type SmsMutlucellOptions,
} from './config/mutlucell.config.ts';

/** The setup of `SmsMutlucell`: `.configure(...)`, `.attach()`. */
export class SmsMutlucellSetup extends SmsSetup<SmsMutlucell, SmsMutlucellOptions> {}

/** The fewest characters of an alphanumeric sender id (BTK's rule, sms-22). */
const MIN_SENDER_ID = 3;

/** The most characters of an alphanumeric sender id (BTK's rule, sms-22). */
const MAX_SENDER_ID = 11;

/** A letter: what tells a sender id from a phone number or a short code. */
const LETTER = /[A-Za-z]/;

/** A sender id that imitates a number: digits, with `O` or `I` standing in for `0` or `1`. */
const NUMBER_LIKE = /^(?=.*\d)[\dOI ]+$/;

/** A minute, the unit of `tarih` and `bitis`. */
const MINUTE_MS = 60_000;

/** A Turkish number in E.164. */
const TURKISH = /^\+90\d{10}$/;

/**
 * A character XML 1.0 cannot hold, or should not: the control characters but tab, line feed and
 * carriage return, and the non-characters U+FFFE and U+FFFF.
 * @see XML 1.0 (Fifth Edition) 2.2
 */
const NOT_XML = /(?![\t\n\r])[\p{Cc}\uFFFE\uFFFF]/u;

/** The characters XML escapes, with their entities. */
const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/** The answer of a send: `$`, the id of the package, `#` and the credits used. */
const SENT = /^\$(\d+)(?:#[\d.]+)?$/;

/** The answer of the balance: `$` and the credits left. */
const BALANCE = /^\$[\d.]+$/;

/** An error answer: a number. */
const CODE = /^\d+$/;

/** Mutlucell's error codes (the plain-text answer). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '20': SmsRejectedError, // the XML is missing or wrong
  '21': SmsAuthenticationError, // the originator (sender) is not the account's
  '22': SmsQuotaError, // not enough credits
  '23': SmsAuthenticationError, // wrong user name or password
  '24': SmsQuotaError, // another operation of the account is running
  '25': SmsUnavailableError, // SMSC stopped: try again in a minute or two
  '30': SmsAuthenticationError, // the account is not activated
  '34': SmsAuthenticationError, // the account has no API access
};

/** The wall clock of Istanbul, for `tarih` and `bitis` (`yyyy-MM-dd HH:mm`). */
const ISTANBUL = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Decodes an answer that came as bytes (a content type that is no text). */
const DECODER = new TextDecoder();

/**
 * Mutlucell over its XML SMS gateway (`POST /smsgw-ws/sndblkex`), through `HttpClient` of
 * `@leyyo/http`: the user name and password as attributes of the `smspack` element; the XML is
 * built here, every value escaped. `SmsMutlucell.configure(SMS_MUTLUCELL_CONFIG)` reads
 * `SMS_MUTLUCELL_*`, `.configure({ username, password })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * A message goes as one package to every recipient, Turkish numbers only; Mutlucell answers its id
 * as plain text and no result per recipient (it drops invalid numbers itself). Templates are
 * refused, references and tags dropped. Opening makes no call; `ping` reads the credits
 * (`POST /smsgw-ws/gtcrdtex`).
 */
export class SmsMutlucell extends SmsBase<HttpClient, SmsMutlucellOptions> {
  /** The provider sends Turkish letters with the Turkish single shift table (sms-11). */
  override readonly shiftTable = 'turkish' as const;
  /** The setup of a Mutlucell connection; `main` without a name. */
  static create(name?: string): SmsMutlucellSetup {
    return new SmsMutlucellSetup(
      name,
      (settings, n, _library, hooks) => new SmsMutlucell(n, settings, hooks),
      SmsMutlucellConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsMutlucellOptions, SmsMutlucellOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('mutlucell', name, settings, undefined, hooks);
    // The table the parts are counted with (`shiftTable`); attaching it again does nothing.
    smsShiftTables.attach(turkishShiftTable);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsMutlucellOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.mutlucell.wrong-sender-id`, `leyyo.sms.mutlucell.missing-credentials`,
   * `leyyo.sms.mutlucell.wrong-option`.
   */
  protected open(): Promise<HttpClient> {
    this._checkFrom();
    const { username, password, iysBrandCode, baseUrl, callTimeoutMs } = this.resolved();
    if (username.trim() === '' || password === '') {
      throw new DeveloperError(
        'leyyo.sms.mutlucell.missing-credentials',
        'A Mutlucell connection needs the user name and the password',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Mutlucell takes the user name and the password (or the API key) of the account in every request.',
          fix: 'Give SMS_MUTLUCELL_USERNAME and SMS_MUTLUCELL_PASSWORD.',
        },
      );
    }
    if ([username, password, iysBrandCode ?? ''].some((v) => NOT_XML.test(v))) {
      throw new DeveloperError(
        'leyyo.sms.mutlucell.wrong-option',
        'An option of a Mutlucell connection holds a character XML cannot carry',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The user name, the password and the İYS brand code are attributes of the XML request; XML 1.0 carries no control characters.',
          fix: 'Remove the control characters from SMS_MUTLUCELL_USERNAME, SMS_MUTLUCELL_PASSWORD and SMS_MUTLUCELL_IYS_BRAND_CODE.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'mutlucell',
        baseUrl: baseUrl ?? SMS_MUTLUCELL_BASE_URL,
        // A third party: no correlation id, no baggage; the credentials go in the XML.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: false,
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  /**
   * Checks the `from` of the options, when it is a sender id, against BTK's rule (sms-22).
   * @throws {DeveloperError} `leyyo.sms.mutlucell.wrong-sender-id`.
   */
  private _checkFrom(): void {
    const from = this.resolved().from?.trim();
    if (from === undefined || !LETTER.test(from) || !this._isSenderIdRefused(from)) {
      return;
    }
    throw new DeveloperError(
      'leyyo.sms.mutlucell.wrong-sender-id',
      'The from of a Mutlucell connection breaks the rule of BTK for sender ids',
      {
        connection: this.name,
        driver: this.tech,
        hint: "Since 2026-04-01 the sender id of an application's message in Turkey has 3 to 11 characters, no two spaces in a row, and no letters standing in for the digits of a number (O for 0, I for 1): article 7(3) of BTK's CLI rules, board decision 2025/DK-YED/398.",
        fix: 'Give SMS_MUTLUCELL_FROM a sender id of 3 to 11 characters registered to the account.',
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

  /** Reads the credits left, which proves the user name and password. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><smskredi${this._credentials()}/>`;
    const answer = await this._post(native, 'smsgw-ws/gtcrdtex', xml, signal);
    if (!BALANCE.test(answer)) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const answer = await this._post(native, 'smsgw-ws/sndblkex', this._xmlOf(wire), signal);
    const batchId = SENT.exec(answer)?.[1];
    if (batchId === undefined) {
      throw this._failureOf(answer, 'send');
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
    const byCode = CODES[this._textOf(e.sensitive['body'])];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** Posts an XML request and answers the plain-text answer, trimmed. */
  private async _post(
    native: HttpClient,
    path: string,
    xml: string,
    signal: AbortSignal,
  ): Promise<string> {
    const { body } = await native.post(path, xml, {
      headers: { 'Content-Type': 'text/xml; charset=UTF-8', Accept: '*/*' },
      signal,
      retry: false,
    });
    return this._textOf(body);
  }

  /** A plain-text answer, trimmed, whatever its content type made of it. */
  private _textOf(body: unknown): string {
    if (typeof body === 'string') {
      return body.trim();
    }
    if (typeof body === 'number') {
      return String(body);
    }
    return body instanceof Uint8Array ? DECODER.decode(body).trim() : '';
  }

  /** The error of an answer that is no success: the class of its code, else `SmsProviderError`. */
  private _failureOf(answer: string, op: string): BaseError {
    const cls = (CODE.test(answer) ? CODES[answer] : undefined) ?? SmsProviderError;
    return new cls({ connection: this.name, driver: this.tech, op, reason: answer.slice(0, 64) });
  }

  /**
   * What the gateway cannot take, refused before the call.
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
      // An originator is a name of at most 11 characters.
      refuse('from');
    }
    if (wire.to.some((to) => !TURKISH.test(to))) {
      // The gateway's documents describe Turkish numbers only.
      refuse('to');
    }
    if (NOT_XML.test(wire.text ?? '')) {
      refuse('text');
    }
  }

  /** The `smspack` of a message: one `mesaj` to every recipient. */
  private _xmlOf(wire: WireSms): string {
    const { iysBrandCode, iysRecipientType } = this.resolved();
    const text = wire.text ?? '';
    const charset = this._charsetOf(text);
    const { from, sendAt, validityMs } = wire;
    const start = sendAt ?? new Date();
    const brandCode =
      iysBrandCode === undefined
        ? undefined
        : `${iysBrandCode}${iysRecipientType === 'TACIR' ? '_TACIR' : ''}`;
    const attributes = [
      this._credentials(),
      this._attribute('org', from?.value),
      this._attribute('charset', charset),
      this._attribute('tarih', sendAt === undefined ? undefined : this._istanbul(sendAt)),
      this._attribute(
        'bitis',
        validityMs === undefined
          ? undefined
          : this._istanbul(new Date(start.getTime() + validityMs)),
      ),
      this._attribute('brandCode', brandCode),
    ].join('');
    // Turkish numbers as 90 and ten digits.
    const nums = wire.to.map((to) => to.slice(1)).join(',');
    return (
      `<?xml version="1.0" encoding="UTF-8"?><smspack${attributes}>` +
      `<mesaj><metin>${this._escape(text)}</metin><nums>${nums}</nums></mesaj></smspack>`
    );
  }

  /** The `ka` and `pwd` attributes. */
  private _credentials(): string {
    const { username, password } = this.resolved();
    return `${this._attribute('ka', username)}${this._attribute('pwd', password)}`;
  }

  /** An attribute with a space before it, its value escaped; empty for no value. */
  private _attribute(name: string, value: string | undefined): string {
    return value === undefined ? '' : ` ${name}="${this._escape(value)}"`;
  }

  /** A value with the characters XML escapes as entities (`& < > " '`). */
  private _escape(value: string): string {
    return value.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
  }

  /**
   * The `charset` of a text: the options', else none (`default`) for GSM-7, `turkish` when only
   * the Turkish letters are outside GSM-7, `unicode` otherwise.
   */
  private _charsetOf(text: string): SmsMutlucellCharset | undefined {
    const forced = this.resolved().charset;
    if (forced !== undefined) {
      return forced;
    }
    if (smsSegmentTool.of(text).encoding === 'gsm-7') {
      return undefined;
    }
    return smsSegmentTool.of(text, { shift: 'turkish' }).encoding === 'gsm-7'
      ? 'turkish'
      : 'unicode';
  }

  /**
   * A time as `tarih` and `bitis` take it: `yyyy-MM-dd HH:mm` on the wall clock of Istanbul,
   * rounded up to the minute.
   */
  private _istanbul(date: Date): string {
    const minute = new Date(Math.ceil(date.getTime() / MINUTE_MS) * MINUTE_MS);
    const parts: Record<string, string> = {};
    for (const part of ISTANBUL.formatToParts(minute)) {
      parts[part.type] = part.value;
    }
    const day = `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}`;
    return `${day} ${parts['hour'] ?? ''}:${parts['minute'] ?? ''}`;
  }
}
