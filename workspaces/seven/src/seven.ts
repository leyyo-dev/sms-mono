import { createHash } from 'node:crypto';
import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsBase,
  SmsInvalidError,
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
import { webhookHmac } from '@leyyo/webhook-signature';
import { SMS_SEVEN_BASE_URL, SmsSevenConfig, type SmsSevenOptions } from './config/seven.config.ts';
import { CODES, SEVEN_STATUSES } from './constants.ts';

/** The setup of `SmsSeven`: `.configure(...)`, `.attach()`. */
export class SmsSevenSetup extends SmsSetup<SmsSeven, SmsSevenOptions> {}

/**
 * How far `X-Timestamp` of a webhook may be from now, either way: 30 seconds, as seven.io
 * recommends. Every attempt of a webhook (retries included) is signed anew.
 */
export const SMS_SEVEN_REPORT_TOLERANCE_MS = 30_000;

/** The statuses of a report that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/** The return code of an answer in which every recipient was taken. */
const ALL_SENT = '100';

/** The return code of an answer in which at least one recipient failed. */
const SOME_FAILED = '101';

/** The longest `foreign_id`, which carries the caller's reference. */
const MAX_FOREIGN_ID = 64;

/** The characters of `foreign_id`. */
const FOREIGN_ID = /^[A-Za-z0-9._@-]+$/;

/** A minute, the unit of `ttl`. */
const MINUTE_MS = 60_000;

/** The codes of a balance answer that are failures: the ones of the API key. */
const KEY_CODES: readonly string[] = ['900', '901', '902', '903'];

/** One message of seven.io's answer: its recipient, id, parts and error. */
interface SevenMessage {
  readonly id?: unknown;
  readonly recipient?: unknown;
  readonly parts?: unknown;
  readonly success?: unknown;
  readonly error?: unknown;
  readonly error_text?: unknown;
}

/** The answer of `POST /api/sms` with `Accept: application/json`. */
interface SevenAnswer {
  readonly success?: unknown;
  readonly messages?: unknown;
}

/**
 * seven.io (formerly Sms77) over its SMS API (`POST /api/sms`), through `HttpClient` of
 * `@leyyo/http`, without the SDK: a form body to every recipient at once, the API key of the
 * account in the header `X-Api-Key` (the client's `signer`), the JSON answer
 * (`Accept: application/json`). `SmsSeven.configure(SMS_SEVEN_CONFIG)` reads `SMS_SEVEN_*`,
 * `.configure({ apiKey })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`).
 *
 * seven.io answers a message per recipient, with its id and parts; a recipient it answers with
 * an error is a refused result. Templates are refused, tags dropped; the caller's reference goes
 * as `foreign_id`, returned in the delivery reports. Opening makes no call; `ping` reads the
 * balance of the account.
 */
export class SmsSeven extends SmsBase<HttpClient, SmsSevenOptions> {
  /** The nonces of the webhooks checked in the last `SMS_SEVEN_REPORT_TOLERANCE_MS`, with their end. */
  private readonly _nonces = new Map<string, number>();

  /** The setup of a seven.io connection; `main` without a name. */
  static create(name?: string): SmsSevenSetup {
    return new SmsSevenSetup(
      name,
      (settings, n, _library, hooks) => new SmsSeven(n, settings, hooks),
      SmsSevenConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSevenOptions, SmsSevenOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('seven', name, settings, undefined, hooks);
  }

  /**
   * A `dlr` webhook (`{ webhook_event, webhook_timestamp, data: { msg_id, status, timestamp,
   * foreign_id } }`), checked by its signature: `X-Signature` is the hex HMAC-SHA256, keyed with
   * the signing key of the account, of `X-Timestamp`, `X-Nonce`, the method (`POST`), the address
   * seven.io called (`reportUrl`, else the address of the notification) and the hex MD5 of the
   * body, joined by new lines (and `X-Account-Id` as a sixth line when it came); compared in
   * constant time. `X-Timestamp` is within 30 seconds of now and a nonce is taken once by this
   * connection. A webhook of another event is checked and answers no report.
   * @see https://docs.seven.io/en/rest-api/webhooks
   * @see https://docs.seven.io/en/rest-api/signing
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this._checkSignature(wire);
    const json = this.reportJsonOf(wire);
    if (json['webhook_event'] !== 'dlr') {
      return [];
    }
    const data = json['data'];
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw this.refuseReport('a dlr webhook without data');
    }
    const fields = data as Readonly<Record<string, unknown>>;
    const messageId = this._textOf(fields['msg_id']);
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = this._textOf(fields['status']) ?? '';
    const status = SEVEN_STATUSES[providerStatus] ?? 'unknown';
    const done = Number(fields['timestamp']);
    return [
      {
        messageId,
        status,
        providerStatus,
        ...(ON_THE_WAY.includes(status) || providerStatus === '' ? {} : { reason: providerStatus }),
        ...(Number.isFinite(done) && done > 0
          ? { at: new Date(Math.round(done * 1000)).toISOString() }
          : {}),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSevenOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.seven.missing-api-key`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.seven.missing-api-key',
        'A seven.io connection needs an API key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'seven.io (formerly Sms77) authenticates every call by an API key of the account, sent in the X-Api-Key header.',
          fix: 'Give SMS_SEVEN_API_KEY, an API key made under Developer > API keys of the seven.io dashboard.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'seven',
        baseUrl: baseUrl ?? SMS_SEVEN_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ 'X-Api-Key': apiKey }),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Reads the balance of the account (`GET /api/balance`), which proves the key; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.get('api/balance', {
      headers: { Accept: 'application/json' },
      signal,
      retry: false,
    });
    // A balance is a number (`290.67`) or `{ amount, currency }`; a key's code is a failure.
    const code = this._codeOf(body);
    if (code !== undefined && KEY_CODES.includes(code)) {
      throw this._failureOf(code, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const { body } = await native.post('api/sms', this._formOf(wire), {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      signal,
      retry: false,
    });
    const answer = this._parsedOf(body);
    const code = this._codeOf(answer);
    if (code !== ALL_SENT && code !== SOME_FAILED) {
      throw this._failureOf(code, 'send');
    }
    const messages =
      typeof answer === 'object' && answer !== null ? (answer as SevenAnswer).messages : undefined;
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const answered = messages as readonly SevenMessage[];
    const results = wire.to.map((to, i) => this._resultOf(to, this._messageFor(answered, to, i)));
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

  /** seven.io's return code of an error answer (`900`, `202`), the `reason` of the mapped class. */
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
      // The SMS endpoint sends a text; it has no templates.
      refuse('template');
    }
    const { reference } = wire;
    if (
      reference !== undefined &&
      (reference.length > MAX_FOREIGN_ID || !FOREIGN_ID.test(reference))
    ) {
      // `foreign_id` takes up to 64 of `a-z A-Z 0-9 . - _ @`.
      refuse('reference');
    }
  }

  /** The form of `POST /api/sms`: one message to every recipient, and the given fields. */
  private _formOf(wire: WireSms): string {
    const { from, sendAt, validityMs, reference } = wire;
    const fields: Record<string, string | undefined> = {
      to: wire.to.join(','),
      text: wire.text,
      from: from?.value,
      delay: sendAt === undefined ? undefined : String(Math.floor(sendAt.getTime() / 1000)),
      ttl:
        validityMs === undefined
          ? undefined
          : String(Math.max(Math.ceil(validityMs / MINUTE_MS), 1)),
      foreign_id: reference,
    };
    const form = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      if (value !== undefined) {
        form.append(name, value);
      }
    }
    return form.toString();
  }

  /** The answered message of a recipient: by its number, else at its position. */
  private _messageFor(
    answered: readonly SevenMessage[],
    to: string,
    index: number,
  ): SevenMessage | undefined {
    const digits = this._digitsOf(to);
    return (
      answered.find(
        (m) => typeof m.recipient === 'string' && this._digitsOf(m.recipient) === digits,
      ) ?? answered[index]
    );
  }

  /**
   * The result of one recipient: refused when `success` is not `true`, with its `error` (or
   * `error_text`) as `reason`, else its id and parts.
   */
  private _resultOf(to: string, message: SevenMessage | undefined): SmsRecipientResult {
    if (message?.success !== true) {
      const reason =
        this._textOf(message?.error) ?? this._textOf(message?.error_text) ?? 'not-sent';
      return { to, isAccepted: false, reason };
    }
    const id = this._textOf(message.id);
    const parts = Number(message.parts);
    return {
      to,
      isAccepted: true,
      ...(id === undefined ? {} : { messageId: id }),
      ...(Number.isInteger(parts) && parts > 0 ? { segments: parts } : {}),
    };
  }

  /** The error of a return code other than 100 and 101: its class, else `SmsProviderError`. */
  private _failureOf(code: string | undefined, op: string): BaseError {
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
    });
  }

  /**
   * The return code of an answer: `success` of a JSON answer, or a body that is only a code
   * (`900`), whatever form it came in.
   */
  private _codeOf(answer: unknown): string | undefined {
    const value = this._parsedOf(answer);
    if (typeof value === 'string') {
      return /^\d+$/.test(value) ? value : undefined;
    }
    if (typeof value === 'number') {
      return Number.isInteger(value) ? String(value) : undefined;
    }
    if (typeof value !== 'object' || value === null || !('success' in value)) {
      return undefined;
    }
    const code = this._textOf(value.success);
    return code !== undefined && /^\d+$/.test(code) ? code : undefined;
  }

  /**
   * An answer as a value: the JSON of a text or bytes body, or the trimmed text when it is no
   * JSON; anything else as it is.
   */
  private _parsedOf(answer: unknown): unknown {
    const text =
      answer instanceof Uint8Array
        ? new TextDecoder().decode(answer)
        : typeof answer === 'string'
          ? answer
          : undefined;
    if (text === undefined) {
      return answer;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text.trim();
    }
  }

  /**
   * Checks the signature of a webhook, its time and its nonce.
   * @throws {SmsReportSignatureError} for one that cannot be verified; {DeveloperError}
   * `leyyo.sms.seven.no-signing-key`, `leyyo.sms.seven.report-url`.
   */
  private _checkSignature(wire: WireReport): void {
    const { signingKey, reportUrl } = this.resolved();
    if (signingKey === undefined || signingKey === '') {
      throw new DeveloperError(
        'leyyo.sms.seven.no-signing-key',
        'seven.io webhooks need the signing key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'seven.io signs every webhook with the signing key of the account; it is needed to check them.',
          fix: 'Set SMS_SEVEN_SIGNING_KEY, the signing key of Developer > Settings of the seven.io dashboard (shown once when renewed).',
        },
      );
    }
    const called = reportUrl ?? wire.url;
    if (called === undefined || !URL.canParse(called)) {
      throw new DeveloperError(
        'leyyo.sms.seven.report-url',
        'seven.io webhooks need the absolute address they were sent to',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'seven.io signs a webhook over the full address it called; a relative address cannot be checked.',
          fix: 'Set SMS_SEVEN_REPORT_URL to the webhook address given to seven.io, or give the full address of the notification.',
        },
      );
    }
    const headers = wire.headers;
    const timestamp = headers['x-timestamp'];
    const nonce = headers['x-nonce'];
    const signature = headers['x-signature'];
    if (timestamp === undefined || nonce === undefined || signature === undefined) {
      throw this.refuseReport('no X-Signature, X-Timestamp or X-Nonce');
    }
    if (!webhookHmac.isFresh(timestamp, SMS_SEVEN_REPORT_TOLERANCE_MS)) {
      throw this.refuseReport('X-Timestamp is not within 30 seconds of now');
    }
    const lines = [
      timestamp,
      nonce,
      'POST',
      called,
      createHash('md5').update(wire.bytes).digest('hex'),
    ];
    const account = headers['x-account-id'];
    if (account !== undefined) {
      lines.push(account);
    }
    const expected = webhookHmac.hmac('sha256', signingKey, lines.join('\n'), 'hex');
    if (!webhookHmac.isEqual(expected, signature.toLowerCase())) {
      throw this.refuseReport('X-Signature does not match');
    }
    this._takeNonce(nonce);
  }

  /**
   * Takes a nonce once within `SMS_SEVEN_REPORT_TOLERANCE_MS`, dropping the ones that ran out.
   * @throws {SmsReportSignatureError} for a nonce taken before (a replayed webhook).
   */
  private _takeNonce(nonce: string): void {
    const now = Date.now();
    for (const [seen, end] of this._nonces) {
      if (end <= now) {
        this._nonces.delete(seen);
      }
    }
    if (this._nonces.has(nonce)) {
      throw this.refuseReport('X-Nonce was used before');
    }
    // Twice the tolerance: a timestamp may be up to the tolerance ahead of now.
    this._nonces.set(nonce, now + 2 * SMS_SEVEN_REPORT_TOLERANCE_MS);
  }

  /** The digits of a number (`+49 171...`, `49171...`). */
  private _digitsOf(value: string): string {
    return value.replace(/\D/g, '');
  }

  /** A code or a text as a string; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  }
}
