import { createHmac, timingSafeEqual } from 'node:crypto';
import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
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
  SMS_SMSMESSENGER_BASE_URL,
  SmsSmsmessengerConfig,
  type SmsSmsmessengerOptions,
} from './config/smsmessenger.config.ts';

/** The setup of `SmsSmsmessenger`: `.configure(...)`, `.attach()`. */
export class SmsSmsmessengerSetup extends SmsSetup<SmsSmsmessenger, SmsSmsmessengerOptions> {}

/** The classes of the codes the interactive API lists for a send. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '2': SmsInvalidNumberError, // Invalid mobile number
  '3': SmsRejectedError, // Message cannot be empty
};

/** The texts of the same codes, for an `error` that comes as a text. */
const CODES_BY_TEXT: Readonly<Partial<Record<string, string>>> = {
  'invalid mobile number': '2',
  'message cannot be empty': '3',
};

/** The statuses of a message (`messageStatus` of the API, `status` of a report). */
const STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  SCHEDULING: 'queued',
  SCHEDULED: 'queued',
  SENT: 'sent',
  DELIVERED: 'delivered',
  FAILED: 'failed',
  FAILED_REFUNDED: 'failed',
  FAILED_OPTOUT: 'rejected', // the recipient opted out
};

/** The statuses of a report that are no failure, so they carry no reason. */
const NO_FAILURE: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/** The start of `nonce-date`: `yyyyMMddHHmmss`; an example of the docs has two digits more. */
const NONCE_DATE = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)/;

/** How far behind UTC a clock can be: a wall time is over everywhere this long after it is in UTC. */
const LAST_ZONE_MS = 12 * 60 * 60 * 1000;

/** The reason of a send whose answer does not say what became of the message. */
const NOT_ANSWERED = 'not-answered';

/** An object of an answer, its fields unread. */
type Fields = Readonly<Record<string, unknown>>;

/**
 * SMSMessenger (South Africa) over its REST API (`POST /sms/send`), through `HttpClient` of
 * `@leyyo/http`, without an SDK. `SmsSmsmessenger.configure(SMS_SMSMESSENGER_CONFIG)` reads
 * `SMS_SMSMESSENGER_*`, `.configure({ email, apiToken })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * One recipient per call, each with an id of its own: the answer of `/sms/send-bulk` names no
 * number and its order is not documented. Senders, templates, send times and validities are
 * refused, tags dropped; a reference goes as `dataField`. Opening makes no call; `ping` reads the
 * balance.
 */
export class SmsSmsmessenger extends SmsBase<HttpClient, SmsSmsmessengerOptions> {
  /** The setup of an SMSMessenger connection; `main` without a name. */
  static create(name?: string): SmsSmsmessengerSetup {
    return new SmsSmsmessengerSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsmessenger(n, settings, hooks),
      SmsSmsmessengerConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmsmessengerOptions, SmsSmsmessengerOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsmessenger', name, settings, undefined, hooks);
  }

  /**
   * A delivery report: a POST whose parameters are in a form body or in the query of its address,
   * signed with the secret key of the account (`reportSecret`) in `checksum`, an HMAC-SHA1 of the
   * other parameters. A reply posted to the same address is checked and answers no report. The
   * docs do not say whose number `from` is, nor the time zone of `date`, so `to` and `at` are left
   * out.
   * @see https://sms1.smsmessenger.co.za/app/api
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    const fields = this._signedFieldsOf(wire);
    const messageId = fields['messageId']?.trim() ?? '';
    const providerStatus = fields['status']?.trim() ?? '';
    if (messageId === '' || providerStatus === '') {
      return [];
    }
    const status = STATUSES[providerStatus.toUpperCase()] ?? 'unknown';
    return [
      {
        messageId,
        status,
        providerStatus,
        ...(NO_FAILURE.has(status) ? {} : { reason: providerStatus }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmsmessengerOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsmessenger.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { email, apiToken, baseUrl, callTimeoutMs } = this.resolved();
    if (!email || email.trim() === '' || !apiToken || apiToken.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smsmessenger.missing-credentials',
        'An SMSMessenger connection needs the e-mail address of the account and an API token',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMSMessenger takes the e-mail address of the account and its API token in the headers email and token; the token is made on the "Developer settings" page of the account.',
          fix: 'Give SMS_SMSMESSENGER_EMAIL and SMS_SMSMESSENGER_API_TOKEN.',
        },
      );
    }
    const headers = { email: email.trim(), token: apiToken.trim() };
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsmessenger',
        baseUrl: baseUrl ?? SMS_SMSMESSENGER_BASE_URL,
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

  /** Reads the balance (`GET /account/balance`), which proves the credentials; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('account/balance', {
      headers: { Accept: 'application/json' },
      signal,
      retry: false,
    });
    const answer = this._fieldsOf(this._parsedOf(body));
    if (typeof answer['creditBalance'] !== 'number') {
      throw this._failureOf(answer, 'ping');
    }
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    const fields = this._bodyOf(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const { body } = await native.post(
        'sms/send',
        { ...fields, recipientNumber: to },
        // The API answers XML too.
        { headers: { Accept: 'application/json' }, signal: each, retry: false },
      );
      const answer = this._fieldsOf(this._parsedOf(body));
      const messageId = this._textOf(answer['messageId']);
      // An `error` beside an id: the docs do not say whether the message goes.
      if (messageId === undefined || this._textOf(answer['error']) !== undefined) {
        throw this._failureOf(answer, 'send');
      }
      return { to, isAccepted: true, messageId };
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
    const byCode = CODES[this._codeOf(e.sensitive['body']) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The API's error code, `smsmessenger-<code>`, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined ? undefined : `smsmessenger-${code}`;
  }

  /**
   * The body every recipient of a message shares: `message`, `campaign` and `dataField`.
   * @throws {SmsInvalidError} with the `field`, for what the API cannot take.
   */
  private _bodyOf(wire: WireSms): Fields {
    const { campaign } = this.resolved();
    const { reference, text = '' } = wire;
    if (wire.template !== undefined) {
      this._refuse('template');
    }
    if (wire.from !== undefined) {
      // The request has no sender; the message would come from another one than asked.
      this._refuse('from');
    }
    if (wire.sendAt !== undefined) {
      // `dateToSend` names no time zone, so it could go hours off.
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    return {
      message: text,
      ...(campaign === undefined || campaign.trim() === '' ? {} : { campaign }),
      ...(reference === undefined ? {} : { dataField: reference }),
    };
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * The error of an answer that took no message (with a `2xx`): the class of its code, else
   * `SmsProviderError`, since the message may have gone. The text of an `error` is not documented
   * and may hold a number, so it is only in `sensitive`.
   */
  private _failureOf(answer: Fields, op: string): BaseError {
    const code = this._codeOf(answer);
    const cls = CODES[code ?? ''] ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      reason: code === undefined ? NOT_ANSWERED : `smsmessenger-${code}`,
      $sensitive: { body: answer },
    });
  }

  /**
   * The code of an error answer: `code` (a number), else the code of a documented text in `error`
   * or `message`; whatever form its body came in.
   */
  private _codeOf(body: unknown): string | undefined {
    const answer = this._fieldsOf(this._parsedOf(body));
    const code = this._textOf(answer['code']);
    if (code !== undefined && /^\d{1,6}$/.test(code)) {
      return code;
    }
    const text = this._textOf(answer['error']) ?? this._textOf(answer['message']);
    return text === undefined ? undefined : CODES_BY_TEXT[text.toLowerCase()];
  }

  /**
   * The parameters of a report, after its `checksum` and its age were checked. The parameters are
   * those of the form body when it has a `checksum`, else those of the query.
   * @throws {SmsReportSignatureError} for another checksum, an old report or none of them;
   * {DeveloperError} `leyyo.sms.smsmessenger.no-report-secret` when the options give no secret.
   */
  private _signedFieldsOf(wire: WireReport): Readonly<Record<string, string>> {
    const { reportSecret } = this.resolved();
    if (reportSecret === undefined || reportSecret.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smsmessenger.no-report-secret',
        'SMSMessenger delivery reports need the secret key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMSMessenger signs every report with a secret key of its own, not the API token; it is needed to check them.',
          fix: 'Give SMS_SMSMESSENGER_REPORT_SECRET, the secret key of the "Developer settings" page ("Regenerate" makes a new one).',
        },
      );
    }
    const form = this.reportFormOf(wire);
    const fields =
      form['checksum'] === undefined
        ? this.reportFormOf({ ...wire, body: this._queryOf(wire.url) })
        : form;
    const { checksum = '', ...signed } = fields;
    const given = Buffer.from(checksum.trim(), 'hex');
    const isSigned = this._canonicalsOf(signed)
      .map((c) => createHmac('sha1', reportSecret.trim()).update(c).digest())
      .some((expected) => given.length === expected.length && timingSafeEqual(given, expected));
    if (!isSigned) {
      throw this.refuseReport('the checksum does not match');
    }
    this._checkAge(signed['nonce-date'] ?? '');
    return signed;
  }

  /**
   * What the checksum is made of: the parameters sorted by name, `name=value` joined with `&`. The
   * getting started guide signs the values as they are, the REST API documentation URL-encoded
   * (PHP's `http_build_query`); both are read, as both need the secret.
   */
  private _canonicalsOf(signed: Readonly<Record<string, string>>): readonly string[] {
    const pairs = Object.entries(signed).sort(([a], [b]) => (a < b ? -1 : 1));
    return [
      pairs.map(([k, v]) => `${k}=${v}`).join('&'),
      // PHP encodes `*`, which URLSearchParams keeps.
      new URLSearchParams(pairs).toString().replaceAll('*', '%2A'),
    ];
  }

  /**
   * Refuses a report whose `nonce-date`, after which it may not be used, is over. The docs name no
   * time zone for it, so it is over once it is in the last zone of the world.
   */
  private _checkAge(nonceDate: string): void {
    const parts = NONCE_DATE.exec(nonceDate);
    if (parts === null) {
      throw this.refuseReport('no nonce-date');
    }
    const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = parts
      .slice(1)
      .map(Number);
    if (Date.now() > Date.UTC(year, month - 1, day, hour, minute, second) + LAST_ZONE_MS) {
      throw this.refuseReport('the nonce-date is over');
    }
  }

  /** The query of the address a report came to. */
  private _queryOf(url: string | undefined): string {
    return url === undefined ? '' : new URL(url, 'http://report.invalid').search.slice(1);
  }

  /** The JSON of a text or bytes body (an answer of another content type); else as it is. */
  private _parsedOf(answer: unknown): unknown {
    const text = answer instanceof Uint8Array ? new TextDecoder().decode(answer) : answer;
    if (typeof text !== 'string') {
      return text;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  /** An object's fields; none for anything else. */
  private _fieldsOf(value: unknown): Fields {
    return typeof value === 'object' && value !== null ? (value as Fields) : {};
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }
}
