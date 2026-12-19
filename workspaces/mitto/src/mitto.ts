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
import { SMS_MITTO_BASE_URL, SmsMittoConfig, type SmsMittoOptions } from './config/mitto.config.ts';

/** The setup of `SmsMitto`: `.configure(...)`, `.attach()`. */
export class SmsMittoSetup extends SmsSetup<SmsMitto, SmsMittoOptions> {}

/** A minute, the unit of `validity`. */
const MINUTE_MS = 60_000;

/**
 * The answer of `POST /sms`: `id` of the message (the first part's of a long one), `timestamp`,
 * `responseCode` (`0` for sent) and `responseText`, `textLength`.
 */
interface MittoAnswer {
  readonly id?: unknown;
  readonly responseCode?: unknown;
  readonly responseText?: unknown;
}

/** The classes of Mitto's `responseCode`s other than `0` (sent). */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '1': SmsProviderError, // an internal error
  '2': SmsRejectedError, // an invalid type
  '3': SmsRejectedError, // an empty message
  '4': SmsRejectedError, // a text with characters its type cannot carry
  '5': SmsRejectedError, // an empty sender
  '6': SmsRejectedError, // an invalid sender (3-11 letters, 3-14 digits)
  '7': SmsInvalidNumberError, // an empty receiver
  '8': SmsInvalidNumberError, // an invalid receiver (not E.164)
};

/** The statuses of Mitto's delivery reports. */
const MITTO_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  SENT: 'sent',
  // Held at the SMSC while the handset is away; tried again for up to 48 hours.
  BUFFERED: 'sent',
  DELIVERED: 'delivered',
  UNDELIVERED: 'failed',
  FAILED: 'rejected',
  EXPIRED: 'expired',
};

/** The statuses of a report that are no failure, so they carry no reason. */
const NO_FAILURE: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/**
 * Mitto over its SMS API (`POST https://rest.mittoapi.com/sms`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: a JSON body, the API key in `X-Mitto-API-Key` (and the source
 * address on the account's IP whitelist). `SmsMitto.configure(SMS_MITTO_CONFIG)` reads
 * `SMS_MITTO_*`, `.configure({ apiKey, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * `POST /sms` takes one number, so a message goes as one call per recipient (`deliverEach`) and
 * every recipient gets the id its delivery reports carry. Templates and scheduled sends are
 * refused, tags dropped; a sender is required. Opening makes no call.
 */
export class SmsMitto extends SmsBase<HttpClient, SmsMittoOptions> {
  /** The setup of a Mitto connection; `main` without a name. */
  static create(name?: string): SmsMittoSetup {
    return new SmsMittoSetup(
      name,
      (settings, n, _library, hooks) => new SmsMitto(n, settings, hooks),
      SmsMittoConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsMittoOptions, SmsMittoOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('mitto', name, settings, undefined, hooks);
  }

  /**
   * A delivery report: the query of a GET to the callback address, or the form or JSON body of a
   * POST, its keys read case-insensitively (`msgid`, `status`, `receiver`, `errorcode`,
   * `sendtimestamp`), checked by the secret of its address (`reportSecret`, the query parameter
   * `secret`), since Mitto signs no report. One report per callback.
   * @see https://docs.mitto.ch/sms-bulk-sms-api-reference/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields = this._reportFieldsOf(wire);
    const messageId = fields.get('msgid');
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = fields.get('status') ?? '';
    const status = MITTO_STATUSES[providerStatus.toUpperCase()] ?? 'unknown';
    const receiver = fields.get('receiver');
    const code = fields.get('errorcode');
    const reason = code !== undefined && code !== '0' ? code : providerStatus;
    const seconds = Number(fields.get('sendtimestamp'));
    return [
      {
        messageId,
        ...(receiver === undefined
          ? {}
          : { to: receiver.startsWith('+') ? receiver : `+${receiver}` }),
        status,
        providerStatus,
        ...(NO_FAILURE.has(status) || reason === '' ? {} : { reason }),
        ...(Number.isFinite(seconds) && seconds > 0
          ? { at: new Date(seconds * 1000).toISOString() }
          : {}),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsMittoOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.mitto.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.mitto.missing-credentials',
        'A Mitto connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Mitto takes the API key of the account in the X-Mitto-API-Key header of every call.',
          fix: 'Give SMS_MITTO_API_KEY, the API key Mitto gave the account, and have the address the calls come from whitelisted.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'mitto',
        baseUrl: baseUrl ?? SMS_MITTO_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ 'x-mitto-api-key': apiKey }),
        // 0 leaves the time to the client's provider.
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
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post<MittoAnswer | undefined>('sms', this._bodyOf(wire, to), {
        signal: each,
        retry: false,
      });
      const result: SmsRecipientResult = { to, isAccepted: true, messageId: this._idOf(body) };
      return result;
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
    // An error answer may carry Mitto's own responseCode in its body too.
    const byCode = CODES[this._codeOf(e.sensitive['body']) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** Mitto's `responseCode` of an error, `mitto-<code>`, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined ? undefined : `mitto-${code}`;
  }

  /** The `responseCode` of an answer other than `0`, as text; `undefined` for none. */
  private _codeOf(body: unknown): string | undefined {
    if (typeof body !== 'object' || body === null) {
      return undefined;
    }
    const code = (body as MittoAnswer).responseCode;
    const text = typeof code === 'number' ? String(code) : typeof code === 'string' ? code : '';
    return text === '' || text === '0' ? undefined : text;
  }

  /**
   * The message id of a successful answer.
   * @throws {SmsRejectedError} the class of its `responseCode` (`SmsInvalidNumberError`, `SmsProviderError` for an unknown one or an answer
   * without an id), the answer in its sensitive params.
   */
  private _idOf(body: MittoAnswer | undefined): string {
    const code = this._codeOf(body);
    const id = body?.id;
    if (code === undefined && typeof id === 'string' && id !== '') {
      return id;
    }
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    throw new cls({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      ...(code === undefined ? {} : { reason: `mitto-${code}` }),
      $sensitive: { body },
    });
  }

  /**
   * What the SMS API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The SMS API has no templates; the text is sent as it is.
      refuse('template');
    }
    if (wire.sendAt !== undefined) {
      // The request has no time to send at.
      refuse('send-at');
    }
    const from = wire.from;
    // Mitto needs a sender: 3-11 letters and digits, or a number of 3-14 digits.
    if (from === undefined) {
      refuse('from');
    } else {
      const length = from.value.replace(/^\+/, '').length;
      if (length < 3 || (from.kind !== 'alphanumeric' && length > 14)) {
        refuse('from');
      }
    }
  }

  /**
   * The body of one recipient: `from` (a number without its `+`), `to` (E.164 without `+`),
   * `text`, `type` (`Unicode` for a UCS-2 text, else `GSM`), `reference`, `validity` (minutes,
   * rounded up) and `callback`.
   */
  private _bodyOf(wire: WireSms, to: string): Record<string, unknown> {
    const { callbackUrl } = this.resolved();
    const { from, validityMs, reference } = wire;
    const fields: Record<string, unknown> = {
      from: from?.kind === 'phone' ? from.value.replace(/^\+/, '') : from?.value,
      to: to.replace(/^\+/, ''),
      text: wire.text ?? '',
      type: wire.counted?.encoding === 'ucs-2' ? 'Unicode' : 'GSM',
      reference,
      validity:
        validityMs === undefined ? undefined : Math.max(Math.ceil(validityMs / MINUTE_MS), 1),
      callback: callbackUrl,
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /**
   * The fields of a report, keys in lower case: the query of its address, then a form or JSON
   * body (told apart by `Content-Type`), the body winning.
   */
  private _reportFieldsOf(wire: WireReport): ReadonlyMap<string, string> {
    const fields = new Map<string, string>();
    const put = (key: string, value: unknown): void => {
      const text =
        typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
      if (text !== '') {
        fields.set(key.toLowerCase(), text);
      }
    };
    if (wire.url !== undefined) {
      for (const [key, value] of new URL(wire.url, 'http://report.invalid').searchParams) {
        put(key, value);
      }
    }
    if (wire.body.trim() !== '') {
      const isJson = (wire.headers['content-type'] ?? '').toLowerCase().includes('json');
      const body = isJson ? this.reportJsonOf(wire) : this.reportFormOf(wire);
      for (const [key, value] of Object.entries(body)) {
        put(key, value);
      }
    }
    return fields;
  }
}
