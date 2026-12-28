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
import {
  SMS_TYNTEC_BASE_URL,
  SmsTyntecConfig,
  type SmsTyntecOptions,
} from './config/tyntec.config.ts';

/** The setup of `SmsTyntec`: `.configure(...)`, `.attach()`. */
export class SmsTyntecSetup extends SmsSetup<SmsTyntec, SmsTyntecOptions> {}

/** A minute, the unit of `validity`. */
const MINUTE_MS = 60_000;

/** The parts tyntec allows a message by default (`partLimit`). */
const DEFAULT_PART_LIMIT = 4;

/** The answer of `POST /messaging/v1/sms`: the `requestId` of the message. */
interface TyntecAnswer {
  readonly requestId?: unknown;
}

/** An error answer: a problem of RFC 7807 (`type`, `title`, `status`, `detail`). */
interface TyntecProblem {
  readonly type?: unknown;
}

/** The classes of the problem types tyntec documents, by the last segment of `type`. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  DataNotParseable: SmsRejectedError, // a body tyntec cannot read
};

/** The delivery states of tyntec. */
const TYNTEC_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  ACCEPTED: 'queued',
  // Active at tyntec: in retry, or handed to an operator.
  BUFFERED: 'sent',
  DELIVERED: 'delivered',
  EXPIRED: 'expired',
  REJECTED: 'rejected',
  UNDELIVERABLE: 'failed',
};

/** The statuses of a report that are no failure, so they carry no reason. */
const NO_FAILURE: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/**
 * tyntec over its SMS API (`POST https://api.tyntec.com/messaging/v1/sms`), through `HttpClient`
 * of `@leyyo/http`, without an SDK: a JSON body, the API key in the header `apikey`.
 * `SmsTyntec.configure(SMS_TYNTEC_CONFIG)` reads `SMS_TYNTEC_*`, `.configure({ apiKey, from })`
 * takes the options. The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * The API takes one number per call, so a message goes as one call per recipient (`deliverEach`)
 * and every recipient gets the `requestId` its delivery reports carry. Templates are refused, tags
 * dropped; a sender is required. Opening makes no call.
 */
export class SmsTyntec extends SmsBase<HttpClient, SmsTyntecOptions> {
  /** The setup of a tyntec connection; `main` without a name. */
  static create(name?: string): SmsTyntecSetup {
    return new SmsTyntecSetup(
      name,
      (settings, n, _library, hooks) => new SmsTyntec(n, settings, hooks),
      SmsTyntecConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsTyntecOptions, SmsTyntecOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('tyntec', name, settings, undefined, hooks);
  }

  /**
   * A delivery report: the JSON body of a POST to the callback address (the fields of the message
   * status: `requestId`, `status`, `to`, `errorCode`, `doneDate`, `reference`), or the query of a
   * GET, keys read case-insensitively; checked by the secret of its address (`reportSecret`, the
   * query parameter `secret`), since tyntec signs no report. One report per callback.
   * @see https://api.tyntec.com/reference/sms/current.html
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields = this._reportFieldsOf(wire);
    const messageId = fields.get('requestid');
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = fields.get('status') ?? '';
    const status = TYNTEC_STATUSES[providerStatus.toUpperCase()] ?? 'unknown';
    const to = fields.get('to');
    const code = fields.get('errorcode');
    const reason = code !== undefined && code !== '0' ? code : providerStatus;
    const at = this._timeOf(fields.get('donedate'));
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to: to.startsWith('+') ? to : `+${to}` }),
        status,
        providerStatus,
        ...(NO_FAILURE.has(status) || reason === '' ? {} : { reason }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsTyntecOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.tyntec.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.tyntec.missing-credentials',
        'A tyntec connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'tyntec takes the API key of the account in the apikey header of every call.',
          fix: 'Give SMS_TYNTEC_API_KEY, the API key of the tyntec account (my.tyntec.com, API settings).',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'tyntec',
        baseUrl: baseUrl ?? SMS_TYNTEC_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ apikey: apiKey }),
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
      const { body } = await native.post<TyntecAnswer | undefined>(
        'messaging/v1/sms',
        this._bodyOf(wire, to),
        { signal: each, retry: false },
      );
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
    const byCode = CODES[this._problemOf(e.sensitive['body']) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The problem type of an error, `tyntec-<type>`, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const type = e instanceof BaseError ? this._problemOf(e.sensitive['body']) : undefined;
    return type === undefined ? undefined : `tyntec-${type}`;
  }

  /**
   * The last segment of the `type` of a problem (`https://docs.tyntec.com/problems/DataNotParseable`
   * -> `DataNotParseable`); `undefined` for none or one that is no plain name.
   */
  private _problemOf(body: unknown): string | undefined {
    if (typeof body !== 'object' || body === null) {
      return undefined;
    }
    const type = (body as TyntecProblem).type;
    if (typeof type !== 'string') {
      return undefined;
    }
    const last = type.split('/').pop() ?? '';
    return /^[A-Za-z0-9_-]+$/.test(last) ? last : undefined;
  }

  /**
   * The `requestId` of a successful answer.
   * @throws {SmsProviderError} for an answer without one, the answer in its sensitive params.
   */
  private _idOf(body: TyntecAnswer | undefined): string {
    const id = body?.requestId;
    if (typeof id === 'string' && id !== '') {
      return id;
    }
    throw new SmsProviderError({
      connection: this.name,
      driver: this.tech,
      op: 'send',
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
    if (wire.from === undefined) {
      // `from` is required: a number in the international format or up to 11 characters.
      refuse('from');
    }
  }

  /**
   * The body of one recipient: `to` and `from` (E.164 with its `+`, or the alphanumeric sender),
   * `message`, `encoding` (`UNICODE` for a UCS-2 text, else `GSM7`, so tyntec's transcoder leaves
   * the text alone), `reference`, `sendDateTime` (whole seconds, `+00:00`), `validity` (minutes,
   * rounded up, as text), `partLimit` (only above tyntec's default of 4), `callbackUrl` and
   * `callbackMethod: 'POST'`.
   */
  private _bodyOf(wire: WireSms, to: string): Record<string, unknown> {
    const { callbackUrl } = this.resolved();
    const { from, validityMs, reference, sendAt, counted } = wire;
    const segments = counted?.segments ?? 1;
    const fields: Record<string, unknown> = {
      to,
      from: from?.value,
      message: wire.text ?? '',
      encoding: counted?.encoding === 'ucs-2' ? 'UNICODE' : 'GSM7',
      reference,
      sendDateTime:
        sendAt === undefined
          ? undefined
          : new Date(Math.ceil(sendAt.getTime() / 1000) * 1000)
              .toISOString()
              .replace(/\.\d{3}Z$/, '+00:00'),
      validity:
        validityMs === undefined
          ? undefined
          : String(Math.max(Math.ceil(validityMs / MINUTE_MS), 1)),
      partLimit: segments > DEFAULT_PART_LIMIT ? segments : undefined,
      callbackUrl,
      callbackMethod: callbackUrl === undefined ? undefined : 'POST',
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /** A time of tyntec (`2018-06-01T00:00:00+0200`) in ISO 8601 UTC; `undefined` for none. */
  private _timeOf(text: string | undefined): string | undefined {
    if (text === undefined) {
      return undefined;
    }
    // An offset without its colon, which not every parser takes.
    const time = Date.parse(text.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
  }

  /**
   * The fields of a report, keys in lower case: the query of its address, then a JSON or form
   * body, the body winning.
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
      // tyntec posts JSON; a body that starts as an object is read as JSON without the header too.
      const isJson =
        (wire.headers['content-type'] ?? '').toLowerCase().includes('json') ||
        wire.body.trimStart().startsWith('{');
      const body = isJson ? this.reportJsonOf(wire) : this.reportFormOf(wire);
      for (const [key, value] of Object.entries(body)) {
        put(key, value);
      }
    }
    return fields;
  }
}
