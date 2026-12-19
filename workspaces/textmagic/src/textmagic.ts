import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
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
  SMS_TEXTMAGIC_BASE_URL,
  SmsTextmagicConfig,
  type SmsTextmagicOptions,
} from './config/textmagic.config.ts';

/** The setup of `SmsTextmagic`: `.configure(...)`, `.attach()`. */
export class SmsTextmagicSetup extends SmsSetup<SmsTextmagic, SmsTextmagicOptions> {}

/**
 * The answer of `POST /api/v2/messages` (201): `type` (`message` for one number, `session` for
 * several, `schedule` for a scheduled send, `bulk` for over 1,000), `id`, and the ids of each kind.
 */
interface TextmagicAnswer {
  readonly id?: unknown;
  readonly href?: unknown;
  readonly type?: unknown;
  readonly messageId?: unknown;
  readonly sessionId?: unknown;
  readonly scheduleId?: unknown;
  readonly bulkId?: unknown;
}

/** An error answer: `code` (the HTTP status), `message`, and `errors` of a failed validation. */
interface TextmagicError {
  readonly code?: unknown;
  readonly message?: unknown;
  readonly errors?: unknown;
}

/** The delivery statuses of Textmagic (`status` of a message and of its callback). */
const TEXTMAGIC_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  q: 'queued', // queued on the Textmagic server
  s: 'queued', // scheduled to be sent later
  r: 'sent', // sent to the mobile operator
  a: 'sent', // acknowledged by the mobile operator
  b: 'sent', // queued by the mobile operator
  d: 'delivered',
  e: 'failed', // an error while sending
  f: 'failed', // an error while delivering
  j: 'rejected', // rejected by the mobile operator
  g: 'rejected', // the contact unsubscribed (Textmagic's own rejection)
  u: 'unknown',
};

/** The statuses of a report that are no failure, so they carry no reason. */
const NO_FAILURE: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/** The most parts of a text: Textmagic sends 1 to 6 parts (`partsCount`). */
const MAX_PARTS = 6;

/** A reference Textmagic can carry: `referenceId` is an integer, kept to 9 digits. */
const REFERENCE = /^[1-9]\d{0,8}$/;

/** A template id of Textmagic: an integer. */
const TEMPLATE_ID = /^[1-9]\d*$/;

/**
 * Textmagic over its REST API v2 (`POST https://rest.textmagic.com/api/v2/messages`), through
 * `HttpClient` of `@leyyo/http`, without an SDK: a JSON body, the user name and the API key of
 * the account in `X-TM-Username` and `X-TM-Key` (the client's `signer`).
 * `SmsTextmagic.configure(SMS_TEXTMAGIC_CONFIG)` reads `SMS_TEXTMAGIC_*`,
 * `.configure({ username, apiKey })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * Textmagic answers a `messageId` only for a send to one number (several get a session id, over
 * 1,000 a bulk id), so a message goes as one call per recipient (`deliverEach`) and every
 * recipient gets the id its delivery callbacks carry. A scheduled message goes as one call to
 * every recipient, answered by its schedule id. A template is sent by its numeric id without
 * values; validity is refused, tags dropped, a reference sent only as an integer. Opening makes no
 * call; `ping` calls `GET /api/v2/ping`.
 */
export class SmsTextmagic extends SmsBase<HttpClient, SmsTextmagicOptions> {
  /** The setup of a Textmagic connection; `main` without a name. */
  static create(name?: string): SmsTextmagicSetup {
    return new SmsTextmagicSetup(
      name,
      (settings, n, _library, hooks) => new SmsTextmagic(n, settings, hooks),
      SmsTextmagicConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsTextmagicOptions, SmsTextmagicOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('textmagic', name, settings, undefined, hooks);
  }

  /**
   * A delivery status callback: the message resource as JSON (a form is read the same), checked by
   * the secret of its address (`reportSecret`, the query parameter `secret`), since Textmagic signs
   * no callback. One report: `id`, `receiver`, `status`, `rejectReason` as the reason of a failure,
   * `deliveredAt` (else `messageTime`) as its time.
   * @see https://docs.textmagic.com/#section/Delivery-status-callback
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const isForm = (wire.headers['content-type'] ?? '')
      .toLowerCase()
      .includes('x-www-form-urlencoded');
    const fields: Readonly<Record<string, unknown>> = isForm
      ? this.reportFormOf(wire)
      : this.reportJsonOf(wire);
    const text = (key: string): string | undefined => {
      const value = fields[key];
      return typeof value === 'string' && value !== ''
        ? value
        : typeof value === 'number'
          ? String(value)
          : undefined;
    };
    const messageId = text('id');
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = text('status') ?? '';
    const status = TEXTMAGIC_STATUSES[providerStatus] ?? 'unknown';
    const receiver = text('receiver');
    const reason = text('rejectReason') ?? providerStatus;
    const at = this._timeOf(text('deliveredAt') ?? text('messageTime'));
    return [
      {
        messageId,
        ...(receiver === undefined
          ? {}
          : { to: receiver.startsWith('+') ? receiver : `+${receiver}` }),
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
  protected override transportOf(options: SmsTextmagicOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.textmagic.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || username.trim() === '' || !apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.textmagic.missing-credentials',
        'A Textmagic connection needs the user name and an API key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Textmagic takes the user name and an API key of its REST API v2 in the X-TM-Username and X-TM-Key headers of every call; a v1 key does not work.',
          fix: 'Give SMS_TEXTMAGIC_USERNAME and SMS_TEXTMAGIC_API_KEY, a key made under Settings > API of Textmagic.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'textmagic',
        baseUrl: baseUrl ?? SMS_TEXTMAGIC_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ 'X-TM-Username': username, 'X-TM-Key': apiKey }),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /** Calls `GET /api/v2/ping`, which proves the credentials; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await native.get('api/v2/ping', { signal, retry: false });
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    if (wire.sendAt !== undefined) {
      const { body } = await native.post<TextmagicAnswer | undefined>(
        'api/v2/messages',
        this._bodyOf(wire, wire.to),
        { signal, retry: false },
      );
      const batchId = this._idOf(body, 'scheduleId');
      return { batchId, results: wire.to.map((to) => ({ to, isAccepted: true })) };
    }
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post<TextmagicAnswer | undefined>(
        'api/v2/messages',
        this._bodyOf(wire, [to]),
        { signal: each, retry: false },
      );
      return { to, isAccepted: true, messageId: this._idOf(body, 'messageId') };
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
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    if (status === 400 && this._isPhonesError(e.sensitive['body'])) {
      return SmsInvalidNumberError;
    }
    return this.classOfStatus(status);
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    const { template } = wire;
    if (
      template !== undefined &&
      (!TEMPLATE_ID.test(template.id) || Object.keys(template.data ?? {}).length > 0)
    ) {
      // `templateId` is an integer; its fields come from the contacts, never from the request.
      refuse('template');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      refuse('validity');
    }
    if ((wire.counted?.segments ?? 0) > MAX_PARTS) {
      refuse('text');
    }
  }

  /**
   * The JSON body of `POST /api/v2/messages`: `text` or `templateId`, `phones` (comma separated,
   * without `+`), `from`, `sendingTime` of a scheduled send and `referenceId` of an integer
   * reference.
   */
  private _bodyOf(wire: WireSms, to: readonly string[]): Record<string, unknown> {
    const { from, template, sendAt, reference } = wire;
    const fields: Record<string, unknown> = {
      ...(template === undefined ? { text: wire.text ?? '' } : { templateId: Number(template.id) }),
      phones: to.map((n) => this._numberOf(n)).join(','),
      from:
        from === undefined
          ? undefined
          : from.kind === 'alphanumeric'
            ? from.value
            : this._numberOf(from.value),
      sendingTime: sendAt === undefined ? undefined : Math.floor(sendAt.getTime() / 1000),
      referenceId:
        reference !== undefined && REFERENCE.test(reference) ? Number(reference) : undefined,
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /**
   * The id of a successful answer: `messageId` of a send to one number, `scheduleId` of a
   * scheduled one (`id` when the answer is of that `type` and lacks it).
   * @throws {SmsProviderError} for an answer without the id, the answer in its sensitive params.
   */
  private _idOf(body: TextmagicAnswer | undefined, key: 'messageId' | 'scheduleId'): string {
    const type = key === 'messageId' ? 'message' : 'schedule';
    const id = body?.[key] ?? (body?.type === type ? body.id : undefined);
    if ((typeof id === 'number' && Number.isFinite(id)) || (typeof id === 'string' && id !== '')) {
      return String(id);
    }
    throw new SmsProviderError({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      $sensitive: { body },
    });
  }

  /** Whether a 400 names `phones` among its invalid fields (`errors.fields.phones`). */
  private _isPhonesError(body: unknown): boolean {
    let value = body;
    if (value instanceof Uint8Array) {
      value = new TextDecoder().decode(value);
    }
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        return false;
      }
    }
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    const { errors } = value as TextmagicError;
    if (typeof errors !== 'object' || errors === null || !('fields' in errors)) {
      return false;
    }
    const { fields } = errors;
    return typeof fields === 'object' && fields !== null && 'phones' in fields;
  }

  /** A time of Textmagic (`2019-08-12T11:43:37+0000`) as ISO 8601; `undefined` when unreadable. */
  private _timeOf(value: string | undefined): string | undefined {
    if (value === undefined) {
      return undefined;
    }
    const time = Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
  }

  /** A number as Textmagic writes it: E.164 without `+`. */
  private _numberOf(value: string): string {
    return value.startsWith('+') ? value.slice(1) : value;
  }
}
