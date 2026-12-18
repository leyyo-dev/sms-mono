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
  SMS_CELLSYNT_BASE_URL,
  SmsCellsyntConfig,
  type SmsCellsyntOptions,
} from './config/cellsynt.config.ts';

/** The setup of `SmsCellsynt`: `.configure(...)`, `.attach()`. */
export class SmsCellsyntSetup extends SmsSetup<SmsCellsynt, SmsCellsyntOptions> {}

/** The most parts of one long SMS (`allowconcat`): 6, at most 918 GSM-7 characters. */
export const SMS_CELLSYNT_MAX_PARTS = 6;

/** The statuses of Cellsynt's delivery reports. */
const CELLSYNT_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  buffered: 'queued',
  delivered: 'delivered',
  failed: 'failed',
};

/** The answer of an accepted send: `OK:`, a space and the tracking ids, one per part. */
const SENT = /^OK:\s*(\S.*)$/s;

/** The answer of a refused send: `Error:`, a space and the error text. */
const FAILED = /^Error:\s*(.*)$/s;

/**
 * Cellsynt's error texts (the plain-text answer `Error: <text>`), matched in this order. Only
 * `Out of credits` and the `Parameter <name> ...` texts are documented; every `Error:` is a
 * permanent error of the request, so another text is `SmsRejectedError`.
 */
const TEXTS: readonly (readonly [RegExp, SmsErrorClass])[] = [
  [/out of credit/i, SmsQuotaError],
  [/username|password|authenticat|login/i, SmsAuthenticationError],
  [/destination/i, SmsInvalidNumberError],
];

/** The longest reason taken from an error text. */
const MAX_REASON = 64;

/** Decodes an answer that came as bytes (a content type that is no text). */
const DECODER = new TextDecoder();

/**
 * Cellsynt over its HTTP SMS gateway (`POST /sms.php` of `https://se-1.cellsynt.net`), through
 * `HttpClient` of `@leyyo/http`: the user name and password in the form body of every send, never
 * in the address. `SmsCellsynt.configure(SMS_CELLSYNT_CONFIG)` reads `SMS_CELLSYNT_*`,
 * `.configure({ username, password })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * A message goes as one request per recipient (`deliverEach`); Cellsynt answers the tracking ids
 * of its parts (`OK: <id>,<id>`) or an error text (`Error: <text>`). Templates and scheduled
 * sends are refused, references and tags dropped. Opening makes no call, nor does `ping` (the
 * gateway has no free call).
 */
export class SmsCellsynt extends SmsBase<HttpClient, SmsCellsyntOptions> {
  /** The setup of a Cellsynt connection; `main` without a name. */
  static create(name?: string): SmsCellsyntSetup {
    return new SmsCellsyntSetup(
      name,
      (settings, n, _library, hooks) => new SmsCellsynt(n, settings, hooks),
      SmsCellsyntConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsCellsyntOptions, SmsCellsyntOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('cellsynt', name, settings, undefined, hooks);
  }

  /**
   * A delivery report (an HTTP `GET` with `trackingid`, `status` and `destination` in the query),
   * checked by the secret of its address (`reportSecret`, the query parameter `secret`), since
   * Cellsynt signs no report. The fields are read from the query, or from a form body. The
   * `messageId` is the tracking id of one part; the report has no time.
   * @see https://www.cellsynt.com/pdf/Cellsynt_SMS_gateway_HTTP_interface_(English).pdf
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const query =
      wire.url === undefined ? undefined : new URL(wire.url, 'http://report.invalid').searchParams;
    const form = this.reportFormOf(wire);
    const field = (name: string): string => query?.get(name) ?? form[name] ?? '';
    const messageId = field('trackingid');
    if (messageId === '') {
      return [];
    }
    const providerStatus = field('status');
    const status = CELLSYNT_STATUSES[providerStatus] ?? 'unknown';
    const destination = field('destination');
    return [
      {
        messageId,
        ...(/^00\d+$/.test(destination) ? { to: `+${destination.slice(2)}` } : {}),
        status,
        providerStatus,
        ...(status === 'delivered' || status === 'queued' ? {} : { reason: providerStatus }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsCellsyntOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.cellsynt.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, password, baseUrl, callTimeoutMs } = this.resolved();
    if (username.trim() === '' || password === '') {
      throw new DeveloperError(
        'leyyo.sms.cellsynt.missing-credentials',
        'A Cellsynt connection needs the user name and the password',
        {
          connection: this.name,
          driver: this.tech,
          hint: "Cellsynt takes the account's user name and password, received when the account was set up, with every send.",
          fix: 'Give SMS_CELLSYNT_USERNAME and SMS_CELLSYNT_PASSWORD.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'cellsynt',
        baseUrl: baseUrl ?? SMS_CELLSYNT_BASE_URL,
        // A third party: no correlation id, no baggage; the credentials go in the form body.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: false,
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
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
    // The answer to several destinations is not documented (the ids of parts or of recipients):
    // one number per call, so every recipient gets its own tracking ids.
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const { body } = await native.post('sms.php', this._formOf(wire, to), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: '*/*' },
        signal: each,
        retry: false,
      });
      const answer = this._textOf(body);
      const ids = SENT.exec(answer)?.[1]
        ?.split(',')
        .map((i) => i.trim())
        .filter((i) => i !== '');
      const [messageId] = ids ?? [];
      if (ids === undefined || messageId === undefined) {
        throw this._failureOf(answer);
      }
      return { to, isAccepted: true, messageId, segments: ids.length };
    });
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const text = FAILED.exec(this._textOf(e.sensitive['body']))?.[1]?.trim();
    return text === undefined || text === '' ? undefined : text.slice(0, MAX_REASON);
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
    const text = FAILED.exec(this._textOf(e.sensitive['body']))?.[1];
    if (text !== undefined) {
      return this._classOfText(text);
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** A plain-text answer, trimmed, whatever its content type made of it. */
  private _textOf(body: unknown): string {
    if (typeof body === 'string') {
      return body.trim();
    }
    return body instanceof Uint8Array ? DECODER.decode(body).trim() : '';
  }

  /** The class of an error text: the table, else `SmsRejectedError` (a permanent error). */
  private _classOfText(text: string): SmsErrorClass {
    return TEXTS.find(([pattern]) => pattern.test(text))?.[1] ?? SmsRejectedError;
  }

  /**
   * The error of an answer that is no `OK:`: the class of its error text, else
   * `SmsProviderError`.
   */
  private _failureOf(answer: string): BaseError {
    const text = FAILED.exec(answer)?.[1]?.trim();
    const cls = text === undefined ? SmsProviderError : this._classOfText(text);
    return new cls({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      ...(text === undefined || text === '' ? {} : { reason: text.slice(0, MAX_REASON) }),
    });
  }

  /**
   * What the gateway cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      refuse('template');
    }
    if (wire.sendAt !== undefined) {
      // The gateway has no scheduled sending.
      refuse('send-at');
    }
    if ((wire.counted?.segments ?? 1) > SMS_CELLSYNT_MAX_PARTS) {
      refuse('text');
    }
  }

  /** The form of one recipient: the credentials, the number, the sender and the text. */
  private _formOf(wire: WireSms, to: string): string {
    const { username, password } = this.resolved();
    const { from, validityMs, counted } = wire;
    const fields: Record<string, string | undefined> = {
      username,
      password,
      // The international form with a leading 00.
      destination: `00${to.slice(1)}`,
      type: counted?.encoding === 'ucs-2' ? 'unicode' : 'text',
      charset: 'UTF-8',
      text: wire.text ?? '',
      allowconcat: String(counted?.segments ?? 1),
      originatortype:
        from === undefined
          ? undefined
          : from.kind === 'phone'
            ? 'numeric'
            : from.kind === 'short-code'
              ? 'shortcode'
              : 'alpha',
      // A phone number without its leading +.
      originator: from === undefined ? undefined : from.value.replace(/^\+/, ''),
      // A Unix time in seconds, rounded up.
      expiry:
        validityMs === undefined ? undefined : String(Math.ceil((Date.now() + validityMs) / 1000)),
    };
    const form = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      if (value !== undefined) {
        form.append(name, value);
      }
    }
    return form.toString();
  }
}
