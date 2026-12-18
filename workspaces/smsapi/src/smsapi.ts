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
  SMS_SMSAPI_BASE_URL,
  SmsSmsapiConfig,
  type SmsSmsapiOptions,
} from './config/smsapi.config.ts';

/** The setup of `SmsSmsapi`: `.configure(...)`, `.attach()`. */
export class SmsSmsapiSetup extends SmsSetup<SmsSmsapi, SmsSmsapiOptions> {}

/** The most recipients of one request: SMSAPI's recommended limit of a bulk send. */
export const SMS_SMSAPI_MAX_RECIPIENTS = 10_000;

/** The statuses of SMSAPI's delivery reports (`status_name`). */
const SMSAPI_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  QUEUE: 'queued',
  ACCEPTED: 'sent', // taken by the operator
  SENT: 'sent', // sent, no final report
  DELIVERED: 'delivered',
  UNDELIVERED: 'failed',
  FAILED: 'failed',
  STOP: 'failed', // the bulk was stopped by the user
  EXPIRED: 'expired',
  REJECTED: 'rejected',
  UNKNOWN: 'unknown',
  NOT_FOUND: 'unknown',
};

/** The statuses of a report that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/** One message of SMSAPI's answer: its recipient, id, parts and error. */
interface SmsapiEntry {
  readonly id?: unknown;
  readonly number?: unknown;
  readonly submitted_number?: unknown;
  readonly status?: unknown;
  readonly error?: unknown;
  readonly parts?: unknown;
}

/** The answer of `POST /sms.do` with `format=json`: the messages, or an error. */
interface SmsapiAnswer {
  readonly count?: unknown;
  readonly list?: unknown;
  readonly error?: unknown;
  readonly message?: unknown;
}

/** The shortest validity: `expiration_date` is at least 15 minutes after the send. */
const MIN_VALIDITY_MS = 15 * 60 * 1000;

/** The longest validity: `expiration_date` is at most 72 hours after the send. */
const MAX_VALIDITY_MS = 72 * 60 * 60 * 1000;

/** How far ahead `sendAt` may be: 3 months (error 50), taken as 90 days. */
const MAX_SCHEDULE_MS = 90 * 24 * 60 * 60 * 1000;

/** The parts SMSAPI joins by default; more need `max_parts`. */
const DEFAULT_PARTS = 6;

/** The most parts of a text (`max_parts` up to 10, error 12 above). */
const MAX_PARTS = 10;

/** The longest `idx` (error 27). */
const MAX_IDX = 255;

/** The code of a recipient missing from the answer: no valid number (invalid or blacklisted). */
const NO_VALID_NUMBER = '13';

/** SMSAPI's error codes (`error` of the answer, a number or a word). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '8': SmsProviderError, // an error in the request, to report to SMSAPI
  '11': SmsRejectedError, // the text is too long, missing, or has special characters with nounicode
  '12': SmsRejectedError, // more parts than max_parts
  '13': SmsInvalidNumberError, // no valid number (invalid or blacklisted)
  '14': SmsAuthenticationError, // a wrong sender name
  '17': SmsRejectedError, // a FLASH message with special characters
  '18': SmsRejectedError, // a wrong number of parameters
  '19': SmsRejectedError, // too many messages in one request
  '20': SmsRejectedError, // a wrong number of idx values
  '25': SmsRejectedError, // normalize with datacoding
  '27': SmsRejectedError, // idx too long
  '28': SmsRejectedError, // a wrong time_restriction
  '30': SmsRejectedError, // a wrong UDH
  '50': SmsRejectedError, // scheduled more than 3 months ahead
  '52': SmsQuotaError, // too many sends to one number (10 in 60 seconds)
  '53': SmsRejectedError, // an idx used before (check_idx)
  '54': SmsRejectedError, // a wrong date format
  '56': SmsRejectedError, // expiration_date out of its range
  '57': SmsRejectedError, // the number is blacklisted for the user
  '59': SmsRejectedError, // the number is on the opt-out list
  '101': SmsAuthenticationError, // wrong authorization data
  '102': SmsAuthenticationError, // a wrong username or password
  '103': SmsQuotaError, // not enough credits
  '105': SmsAuthenticationError, // the IP address is not allowed (IP filter)
  '106': SmsRejectedError, // a wrong cut.li link
  '200': SmsProviderError, // the message was not submitted
  '201': SmsProviderError, // an internal error of SMSAPI
  '202': SmsQuotaError, // too many concurrent requests
  '203': SmsQuotaError, // too many requests
  '401': SmsAuthenticationError, // the token may not do this
  '999': SmsProviderError, // an internal error of SMSAPI
  authorization_failed: SmsAuthenticationError, // the token was refused
};

/**
 * SMSAPI over its HTTP API (`POST /sms.do`, `format=json`), through `HttpClient` of
 * `@leyyo/http`, without the SDK: a form body to every recipient at once, the OAuth token of the
 * account as `Authorization: Bearer`. The base URL is `https://api.smsapi.com` by default,
 * `https://api.smsapi.pl` (`SMS_SMSAPI_BASE_URL_PL`) for an account of smsapi.pl.
 * `SmsSmsapi.configure(SMS_SMSAPI_CONFIG)` reads `SMS_SMSAPI_*`, `.configure({ token })` takes the
 * options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * SMSAPI answers a message per recipient, with its id and parts; a recipient it leaves out or
 * answers with an error is a refused result. Templates are refused, tags dropped. Opening makes
 * no call; `ping` reads the profile of the account.
 */
export class SmsSmsapi extends SmsBase<HttpClient, SmsSmsapiOptions> {
  /** The setup of an SMSAPI connection; `main` without a name. */
  static create(name?: string): SmsSmsapiSetup {
    return new SmsSmsapiSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsapi(n, settings, hooks),
      SmsSmsapiConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmsapiOptions, SmsSmsapiOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsapi', name, settings, undefined, hooks);
  }

  /**
   * A delivery report (`MsgId`, `status`, `status_name`, `idx`, `donedate`, `to`, ... in the query
   * of a `GET`, or in a form body), checked by the secret of its address (`reportSecret`, the query
   * parameter `secret`), since SMSAPI signs no report. Every field carries up to 5 values, comma
   * separated, one per message; `donedate` is a UNIX time in seconds.
   * @see https://www.smsapi.com/docs/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields: Record<string, string> = {};
    const query = wire.url === undefined ? undefined : new URL(wire.url, 'http://report.invalid');
    for (const [key, value] of query?.searchParams ?? []) {
      fields[key] ??= value;
    }
    if (wire.body.trim() !== '') {
      Object.assign(fields, this.reportFormOf(wire));
    }
    const values = (key: string): readonly string[] => (fields[key] ?? '').split(',');
    const ids = values('MsgId');
    const names = values('status_name');
    const codes = values('status');
    const recipients = values('to');
    const dates = values('donedate');
    return ids.flatMap((messageId, i): SmsReport[] => {
      if (messageId === '') {
        return [];
      }
      const providerStatus = [names[i], codes[i]].find((v) => v !== undefined && v !== '') ?? '';
      const status = SMSAPI_STATUSES[names[i] ?? ''] ?? 'unknown';
      const to = recipients[i] ?? '';
      const done = Number(dates[i]);
      return [
        {
          messageId,
          ...(to === '' ? {} : { to: to.startsWith('+') ? to : `+${to}` }),
          status,
          providerStatus,
          ...(ON_THE_WAY.includes(status) || providerStatus === ''
            ? {}
            : { reason: providerStatus }),
          ...(dates[i] !== '' && Number.isFinite(done) && done > 0
            ? { at: new Date(done * 1000).toISOString() }
            : {}),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmsapiOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsapi.missing-token`.
   */
  protected open(): Promise<HttpClient> {
    const { token, baseUrl, callTimeoutMs } = this.resolved();
    if (!token || token.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.smsapi.missing-token',
        'An SMSAPI connection needs an OAuth token of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMSAPI takes an OAuth token of the account as a Bearer token; it is made in the customer portal (OAuth Tokens on smsapi.com, Tokeny API on smsapi.pl).',
          fix: 'Give SMS_SMSAPI_TOKEN, a token with the SMS scope; SMS_SMSAPI_BASE_URL=https://api.smsapi.pl for an account of smsapi.pl.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsapi',
        baseUrl: baseUrl ?? SMS_SMSAPI_BASE_URL,
        // A third party: no correlation id, no baggage; only its own token.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        tokenProvider: () => Promise.resolve(token),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Reads the profile of the account (`GET /profile`), which proves the token; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get<SmsapiAnswer | undefined>('profile', {
      signal,
      retry: false,
    });
    if (typeof body !== 'object' || body.error !== undefined) {
      throw this._failureOf(body, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post<SmsapiAnswer | undefined>('sms.do', this._formOf(wire), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
      retry: false,
    });
    const list = body?.list;
    if (body?.error !== undefined && body.error !== null) {
      throw this._failureOf(body, 'send');
    }
    if (!Array.isArray(list)) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const entries = list as readonly SmsapiEntry[];
    const results = wire.to.map((to) => this._resultOf(to, this._entryFor(entries, to)));
    if (results.every((r) => !r.isAccepted)) {
      // Every recipient refused: the class of the first one's code.
      const reason = results[0]?.reason;
      const cls = (reason === undefined ? undefined : CODES[reason]) ?? SmsRejectedError;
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
      // SMSAPI's templates take positional param1..param4, not named values.
      refuse('template');
    }
    if ((wire.counted?.segments ?? 0) > MAX_PARTS) {
      refuse('text');
    }
    if (wire.to.length > SMS_SMSAPI_MAX_RECIPIENTS) {
      refuse('to');
    }
    const { validityMs, sendAt, reference } = wire;
    if (
      validityMs !== undefined &&
      (validityMs < MIN_VALIDITY_MS || validityMs > MAX_VALIDITY_MS)
    ) {
      refuse('validity');
    }
    if (sendAt !== undefined && sendAt.getTime() - Date.now() > MAX_SCHEDULE_MS) {
      refuse('send-at');
    }
    if (reference !== undefined && (reference.length > MAX_IDX || reference.includes('|'))) {
      // `|` separates the idx of several recipients (error 20).
      refuse('reference');
    }
  }

  /** The form of `POST /sms.do`: one message to every recipient, and the given fields. */
  private _formOf(wire: WireSms): string {
    const { notifyUrl } = this.resolved();
    const { from, sendAt, validityMs, reference } = wire;
    const start = sendAt?.getTime() ?? Date.now();
    const fields: Record<string, string | undefined> = {
      to: wire.to.map((to) => this._numberOf(to)).join(','),
      from: from === undefined ? undefined : this._numberOf(from.value),
      message: wire.text,
      format: 'json',
      encoding: 'utf-8',
      date: sendAt === undefined ? undefined : String(Math.floor(sendAt.getTime() / 1000)),
      expiration_date:
        validityMs === undefined ? undefined : String(Math.ceil((start + validityMs) / 1000)),
      max_parts: (wire.counted?.segments ?? 0) > DEFAULT_PARTS ? String(MAX_PARTS) : undefined,
      idx: reference,
      notify_url: notifyUrl,
    };
    const form = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      if (value !== undefined) {
        form.append(name, value);
      }
    }
    return form.toString();
  }

  /** The answered message of a recipient, by its number; `undefined` when SMSAPI left it out. */
  private _entryFor(entries: readonly SmsapiEntry[], to: string): SmsapiEntry | undefined {
    const number = this._numberOf(to);
    return entries.find(
      (m) => String(m.number) === number || this._numberOf(String(m.submitted_number)) === number,
    );
  }

  /**
   * The result of one recipient: refused when SMSAPI left it out (`13`, no valid number) or
   * answered an `error` (its code as `reason`), else its id and parts.
   */
  private _resultOf(to: string, entry: SmsapiEntry | undefined): SmsRecipientResult {
    if (entry === undefined) {
      return { to, isAccepted: false, reason: NO_VALID_NUMBER };
    }
    const { id, error } = entry;
    if (error !== undefined && error !== null) {
      return {
        to,
        isAccepted: false,
        reason:
          typeof error === 'string' || typeof error === 'number'
            ? String(error)
            : JSON.stringify(error),
      };
    }
    const parts = Number(entry.parts);
    return {
      to,
      isAccepted: true,
      ...(typeof id === 'string' && id !== '' ? { messageId: id } : {}),
      ...(Number.isInteger(parts) && parts > 0 ? { segments: parts } : {}),
    };
  }

  /** The error of an answer that carries an `error` (also with a `200`): its code first. */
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

  /** The `error` of an answer (`13`, `authorization_failed`), whatever form its body came in. */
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
    if (typeof value !== 'object' || value === null || !('error' in value)) {
      return undefined;
    }
    const { error } = value;
    return typeof error === 'number' || (typeof error === 'string' && error !== '')
      ? String(error)
      : undefined;
  }

  /** A number or a numeric sender as SMSAPI writes it: without `+`. */
  private _numberOf(value: string): string {
    return value.startsWith('+') ? value.slice(1) : value;
  }
}
