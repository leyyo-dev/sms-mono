import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsProviderError,
  SmsQuotaError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  smsSegmentTool,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsSettings,
  type WireSms,
  type SmsTransport,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_MOBILDEV_BASE_URL,
  SmsMobildevConfig,
  type SmsMobildevEncoding,
  type SmsMobildevOptions,
} from './config/mobildev.config.ts';

/** The setup of `SmsMobildev`: `.configure(...)`, `.attach()`. */
export class SmsMobildevSetup extends SmsSetup<SmsMobildev, SmsMobildevOptions> {}

/** The fewest characters of an alphanumeric sender id (BTK's rule, sms-22). */
const MIN_SENDER_ID = 3;

/** The most characters of an alphanumeric sender id (BTK's rule, sms-22). */
const MAX_SENDER_ID = 11;

/** A letter: what tells a sender id from a phone number or a short code. */
const LETTER = /[A-Za-z]/;

/** A sender id that imitates a number: digits, with `O` or `I` standing in for `0` or `1`. */
const NUMBER_LIKE = /^(?=.*\d)[\dOI ]+$/;

/** `Action` of a send. */
const ACTION_SEND = '0';

/** `Action` of the credits and originators of the account. */
const ACTION_BALANCE = '4';

/** A minute, the unit of `SDate` and `EDate`. */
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

/** The answer of a send: `ID:`, maybe a space, and the id of the message. */
const SENT = /^ID:\s*(\d+)/;

/** The first line of the credits answer: the credits left. */
const CREDITS = /^\d+$/;

/** Mobildev's answer codes (the plain-text answer of a request that failed). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '01': SmsAuthenticationError, // wrong user name or password
  '02': SmsQuotaError, // not enough credits
  '06': SmsAuthenticationError, // the originator is not the account's
  '10': SmsUnavailableError, // the message could not be sent now
  '11': SmsProviderError, // an unknown error of Mobildev
};

/** The wall clock of Istanbul, for `SDate` and `EDate`. */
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
 * Mobildev over its XML API (`POST /` of `https://xmlapi.mobildev.com`), through `HttpClient` of
 * `@leyyo/http`: the user name and password as elements of every XML request; the XML is built
 * here, every value escaped. `SmsMobildev.configure(SMS_MOBILDEV_CONFIG)` reads `SMS_MOBILDEV_*`,
 * `.configure({ username, password })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * A message goes as one request per recipient (`deliverEach`), Turkish numbers only; Mobildev
 * answers the id of each (`ID: <id>`) or a two-digit code. Templates are refused, references and
 * tags dropped. Opening makes no call; `ping` reads the credits (`Action` 4).
 */
export class SmsMobildev extends SmsBase<HttpClient, SmsMobildevOptions> {
  /**
   * `.`: headers registered with a dot (`VELO A.S`) are sent through Mobildev; Mobildev publishes
   * no character list, so this comes from a working integration (2026-11-21).
   */
  override readonly senderChars: readonly string[] = ['.'];

  /** The setup of a Mobildev connection; `main` without a name. */
  static create(name?: string): SmsMobildevSetup {
    return new SmsMobildevSetup(
      name,
      (settings, n, _library, hooks) => new SmsMobildev(n, settings, hooks),
      SmsMobildevConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsMobildevOptions, SmsMobildevOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('mobildev', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsMobildevOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.mobildev.wrong-sender-id`, `leyyo.sms.mobildev.missing-credentials`,
   * `leyyo.sms.mobildev.wrong-option`, `leyyo.sms.mobildev.missing-iys-recipient-type`.
   */
  protected open(): Promise<HttpClient> {
    this._checkFrom();
    const { username, password, isCommercial, iysRecipientType, baseUrl, callTimeoutMs } =
      this.resolved();
    if (username.trim() === '' || password === '') {
      throw new DeveloperError(
        'leyyo.sms.mobildev.missing-credentials',
        'A Mobildev connection needs the user name and the password',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Mobildev takes the user name and the password of the account (its API key and secret) in every XML request.',
          fix: 'Give SMS_MOBILDEV_USERNAME and SMS_MOBILDEV_PASSWORD.',
        },
      );
    }
    if ([username, password].some((v) => NOT_XML.test(v))) {
      throw new DeveloperError(
        'leyyo.sms.mobildev.wrong-option',
        'An option of a Mobildev connection holds a character XML cannot carry',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The user name and the password are elements of the XML request; XML 1.0 carries no control characters.',
          fix: 'Remove the control characters from SMS_MOBILDEV_USERNAME and SMS_MOBILDEV_PASSWORD.',
        },
      );
    }
    if (isCommercial === true && iysRecipientType === undefined) {
      throw new DeveloperError(
        'leyyo.sms.mobildev.missing-iys-recipient-type',
        'Commercial messages of Mobildev need the İYS recipient type',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'A commercial message is checked against the İYS consents of one recipient type: BIREYSEL (individuals) or TACIR (merchants).',
          fix: 'Give SMS_MOBILDEV_IYS_RECIPIENT_TYPE=BIREYSEL or TACIR, or leave SMS_MOBILDEV_IS_COMMERCIAL off.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'mobildev',
        baseUrl: baseUrl ?? SMS_MOBILDEV_BASE_URL,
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
   * @throws {DeveloperError} `leyyo.sms.mobildev.wrong-sender-id`.
   */
  private _checkFrom(): void {
    const from = this.resolved().from?.trim();
    if (from === undefined || !LETTER.test(from) || !this._isSenderIdRefused(from)) {
      return;
    }
    throw new DeveloperError(
      'leyyo.sms.mobildev.wrong-sender-id',
      'The from of a Mobildev connection breaks the rule of BTK for sender ids',
      {
        connection: this.name,
        driver: this.tech,
        hint: "Since 2026-04-01 the sender id of an application's message in Turkey has 3 to 11 characters, no two spaces in a row, and no letters standing in for the digits of a number (O for 0, I for 1): article 7(3) of BTK's CLI rules, board decision 2025/DK-YED/398.",
        fix: 'Give SMS_MOBILDEV_FROM a sender id of 3 to 11 characters registered to the account.',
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

  /** Reads the credits left (`Action` 4), which proves the user name and password. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const answer = await this._post(
      native,
      this._xmlOf('MainReportRoot', ACTION_BALANCE, []),
      signal,
    );
    const lines = answer.split(/\r?\n/u).map((i) => i.trim());
    const [first = ''] = lines;
    const isCode = first.length === 2 && lines.filter((i) => i !== '').length === 1;
    if (!CREDITS.test(first) || isCode) {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    // `Numbers` has no documented separator for a list: one number per call.
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const answer = await this._post(native, this._sendXmlOf(wire, to), each);
      const messageId = SENT.exec(answer)?.[1];
      if (messageId === undefined) {
        throw this._failureOf(answer, 'send');
      }
      return { to, isAccepted: true, messageId };
    });
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    // Only a code of the table: the answer is plain text.
    const text = this._textOf(e.sensitive['body']);
    return CODES[text] === undefined ? undefined : text;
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
  private async _post(native: HttpClient, xml: string, signal: AbortSignal): Promise<string> {
    const { body } = await native.post('', xml, {
      headers: { 'Content-Type': 'application/xml; charset=utf-8', Accept: '*/*' },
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
      // An answer such as `10` reads as JSON.
      return String(body);
    }
    return body instanceof Uint8Array ? DECODER.decode(body).trim() : '';
  }

  /** The error of an answer that is no success: the class of its code, else `SmsProviderError`. */
  private _failureOf(answer: string, op: string): BaseError {
    const cls = CODES[answer] ?? SmsProviderError;
    return new cls({ connection: this.name, driver: this.tech, op, reason: answer.slice(0, 64) });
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
      // An originator is a header registered to the account.
      refuse('from');
    }
    if (wire.to.some((to) => !TURKISH.test(to))) {
      // The documents and the examples describe Turkish numbers only.
      refuse('to');
    }
    if (NOT_XML.test(wire.text ?? '')) {
      refuse('text');
    }
  }

  /** The `MainmsgBody` of one recipient (`Action` 0). */
  private _sendXmlOf(wire: WireSms, to: string): string {
    const { isCommercial, iysRecipientType } = this.resolved();
    const text = wire.text ?? '';
    const { from, sendAt, validityMs } = wire;
    const start = sendAt ?? new Date();
    const end = validityMs === undefined ? undefined : new Date(start.getTime() + validityMs);
    return this._xmlOf('MainmsgBody', ACTION_SEND, [
      ['Mesgbody', text],
      // A Turkish number as 90 and ten digits.
      ['Numbers', to.slice(1)],
      ['AccountId', ''],
      ['Originator', from?.value ?? ''],
      ['Blacklist', '1'],
      ['SDate', sendAt === undefined ? '' : this._istanbul(sendAt)],
      ['EDate', end === undefined ? '' : this._istanbul(end)],
      ['Encoding', this._encodingOf(text)],
      ['MessageType', isCommercial === true ? 'C' : 'N'],
      ['RecipientType', isCommercial === true ? (iysRecipientType === 'TACIR' ? 'T' : 'B') : ''],
    ]);
  }

  /** A request: the root, the credentials, the `Action` and the fields, every value escaped. */
  private _xmlOf(
    root: string,
    action: string,
    fields: readonly (readonly [string, string])[],
  ): string {
    const { username, password } = this.resolved();
    const elements = [['UserName', username], ['PassWord', password], ['Action', action], ...fields]
      .map(([name, value]) => `<${name}>${this._escape(value)}</${name}>`)
      .join('');
    return `<${root}>${elements}</${root}>`;
  }

  /** A value with the characters XML escapes as entities (`& < > " '`). */
  private _escape(value: string): string {
    return value.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
  }

  /** The `Encoding` of a text: the options', else `0` for GSM-7, `1` otherwise. */
  private _encodingOf(text: string): SmsMobildevEncoding {
    const forced = this.resolved().encoding;
    if (forced !== undefined) {
      return forced;
    }
    return smsSegmentTool.of(text).encoding === 'gsm-7' ? '0' : '1';
  }

  /**
   * A time as `SDate` and `EDate` take it: `ddMMyyyyHHmm` on the wall clock of Istanbul, rounded
   * up to the minute.
   */
  private _istanbul(date: Date): string {
    const minute = new Date(Math.ceil(date.getTime() / MINUTE_MS) * MINUTE_MS);
    const parts: Record<string, string> = {};
    for (const part of ISTANBUL.formatToParts(minute)) {
      parts[part.type] = part.value;
    }
    const at = (type: string): string => parts[type] ?? '';
    return `${at('day')}${at('month')}${at('year')}${at('hour')}${at('minute')}`;
  }
}
