import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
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
  type WireSender,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
  type SignableRequest,
} from '@leyyo/http';
import {
  SMS_SKEBBY_BASE_URL,
  SmsSkebbyConfig,
  type SmsSkebbyMessageType,
  type SmsSkebbyOptions,
} from './config/skebby.config.ts';

/** The setup of `SmsSkebby`: `.configure(...)`, `.attach()`. */
export class SmsSkebbySetup extends SmsSetup<SmsSkebby, SmsSkebbyOptions> {}

/**
 * The most parts of a text: `max_fragments` of every send, with `truncate: false`, so a longer
 * text is never cut by Skebby; it is refused before the call.
 */
export const SMS_SKEBBY_MAX_PARTS = 7;

/** The longest text Skebby takes, in the units of its encoding. */
const MAX_UNITS = { 'gsm-7': 1000, 'ucs-2': 450 } as const;

/** A minute, the unit of `validity_period_min`. */
const MINUTE_MS = 60_000;

/** The longest `campaign_name`, which carries the caller's reference. */
const MAX_CAMPAIGN = 64;

/** The quality of the messages when the options give none: Classic+, the only one with a sender. */
const DEFAULT_TYPE: SmsSkebbyMessageType = 'GP';

/** Decodes a plain-text answer that came as bytes. */
const DECODER = new TextDecoder();

/** The statuses of Skebby's delivery reports and of `GET /sms/{order_id}`. */
const SKEBBY_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  WAITING: 'queued',
  SCHEDULED: 'queued',
  SENT: 'sent', // handed to the SMS center
  WAIT4DLVR: 'sent',
  DLVRD: 'delivered',
  ERROR: 'failed',
  TIMEOUT: 'expired',
  TOOM4USER: 'rejected', // too many messages from the user
  TOOM4NUM: 'rejected', // too many messages for the number
  UNKNRCPT: 'rejected', // a recipient that cannot be read
  UNKNPFX: 'rejected', // an unknown prefix
  INVALIDDST: 'rejected',
  BLACKLISTED: 'rejected',
  KO: 'rejected', // refused by the SMS center
  INVALIDCONTENTS: 'rejected',
  // DEMO (sent in demo mode) never reaches the network: `unknown`.
};

/** The user key and the access token every call but `GET /token` sends. */
interface SkebbyKeys {
  readonly userKey: string;
  readonly accessToken: string;
}

/** The answer of `POST /sms`. */
interface SkebbyAnswer {
  readonly result?: unknown;
  readonly order_id?: unknown;
  readonly total_sent?: unknown;
}

/**
 * Skebby over its REST API (`POST /sms`), through `HttpClient` of `@leyyo/http`, without an SDK:
 * one order with every recipient in `recipient`, authenticated by the headers `user_key` and
 * `Access_token` (the client's `signer`). The token never expires: the options give it with its user
 * key (`userKey`, `accessToken`), or the driver takes both once from `GET /token` with the
 * registration e-mail and the API password (`username`, `password`, Basic). The 5-minute session
 * key of `GET /login` is not used. `SmsSkebby.configure(SMS_SKEBBY_CONFIG)` reads `SMS_SKEBBY_*`,
 * `.configure({ userKey, accessToken })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * The `order_id` of the answer is the `messageId`; Skebby answers no result per recipient, so every
 * recipient of an accepted order is accepted. Templates are refused, tags dropped; the caller's
 * reference goes as `campaign_name`. Opening makes no call.
 */
export class SmsSkebby extends SmsBase<HttpClient, SmsSkebbyOptions> {
  /** The setup of a Skebby connection; `main` without a name. */
  static create(name?: string): SmsSkebbySetup {
    return new SmsSkebbySetup(
      name,
      (settings, n, _library, hooks) => new SmsSkebby(n, settings, hooks),
      SmsSkebbyConfig,
    );
  }

  /** The keys of the calls: given in the options, or taken from `GET /token`. */
  private _keys: SkebbyKeys | undefined;
  /** The call of `GET /token` on its way: concurrent sends share it. */
  private _login: Promise<SkebbyKeys> | undefined;

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSkebbyOptions, SmsSkebbyOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('skebby', name, settings, undefined, hooks);
  }

  /**
   * The delivery reports of the callback address set in Skebby's panel ("API & MAIL2SMS"), by `GET`
   * (the query) or `POST` (a form): `order_id`, `recipient`, `status`, `delivery_date`. Checked by
   * the secret of the address (`reportSecret`, the query parameter `secret`), since Skebby signs no
   * report. The format of `delivery_date` is not documented, so it is left out.
   * @see https://developers.skebby.it/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields: Readonly<Record<string, string>> =
      wire.body.trim() === '' ? this._queryOf(wire.url) : this.reportFormOf(wire);
    const messageId = fields['order_id'];
    const providerStatus = fields['status'];
    if (messageId === undefined || messageId === '' || providerStatus === undefined) {
      throw this.refuseReport('a report without order_id or status');
    }
    const status = SKEBBY_STATUSES[providerStatus] ?? 'unknown';
    const recipient = fields['recipient'];
    return [
      {
        messageId,
        ...(recipient === undefined || recipient === '' ? {} : { to: this._e164Of(recipient) }),
        status,
        providerStatus,
        ...(status === 'delivered' || status === 'sent' || status === 'queued'
          ? {}
          : { reason: providerStatus }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSkebbyOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.skebby.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { userKey, accessToken, username, password, baseUrl, callTimeoutMs } = this.resolved();
    const hasKeys = this._isGiven(userKey) && this._isGiven(accessToken);
    if (!hasKeys && !(this._isGiven(username) && this._isGiven(password))) {
      throw new DeveloperError(
        'leyyo.sms.skebby.missing-credentials',
        'A Skebby connection needs its user key and access token, or its e-mail and API password',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Skebby authenticates every call by the user key and the access token of GET /token, which never expire; the driver takes them itself from the registration e-mail and the API password.',
          fix: 'Give SMS_SKEBBY_USER_KEY and SMS_SKEBBY_ACCESS_TOKEN (the two halves of the answer of GET /token), or SMS_SKEBBY_USERNAME and SMS_SKEBBY_PASSWORD.',
        },
      );
    }
    this._keys = hasKeys ? { userKey: userKey.trim(), accessToken: accessToken.trim() } : undefined;
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'skebby',
        baseUrl: baseUrl ?? SMS_SKEBBY_BASE_URL,
        // A third party: no correlation id, no baggage; only its own keys.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: (request) => this._sign(request),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own; keys taken from GET /token are forgotten.
    this._keys = undefined;
    this._login = undefined;
    return Promise.resolve();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const type = this.resolved().messageType ?? DEFAULT_TYPE;
    const from = this._check(wire, type);
    await this._keysOf(native, signal);
    const { body } = await this._call(() =>
      native.post<SkebbyAnswer | undefined>('sms', this._requestOf(wire, type, from), {
        signal,
        retry: false,
      }),
    );
    const orderId = this._textOf(body?.order_id);
    if (body?.result !== 'OK' || orderId === undefined) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const segments = wire.counted?.segments;
    return {
      batchId: orderId,
      results: wire.to.map((to) => ({
        to,
        isAccepted: true,
        ...(segments === undefined ? {} : { segments }),
      })),
    };
  }

  /** Reads the credits of the account (`GET /status`), which proves the keys; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await this._keysOf(native, signal);
    await this._call(() => native.get('status', { signal, retry: false }));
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
    // Skebby has no error codes: the details of a 400 are free text.
    const status = e.params['status'];
    if (status === 404) {
      // `POST /sms` and `GET /status`: the user key or the credentials were not found.
      return SmsAuthenticationError;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * The headers of a call: Basic with the e-mail and the API password for `GET /token`, the user key
   * and the access token for every other one.
   */
  private _sign(request: SignableRequest): Readonly<Record<string, string>> {
    if (new URL(request.url).pathname.endsWith('/token')) {
      const { username, password } = this.resolved();
      const basic = Buffer.from(`${username?.trim() ?? ''}:${password ?? ''}`).toString('base64');
      return { Authorization: `Basic ${basic}` };
    }
    const keys = this._keys;
    return keys === undefined ? {} : { user_key: keys.userKey, Access_token: keys.accessToken };
  }

  /** Runs a call with the keys; a `401` forgets keys taken from `GET /token`, for a new login. */
  private async _call<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (e instanceof BaseError && e.params['status'] === 401 && !this._hasGivenKeys()) {
        // The token was revoked (a deactivated account, a new password): the next call takes one.
        this._keys = undefined;
      }
      throw e;
    }
  }

  /** The keys: the given or taken ones, else one call of `GET /token` for concurrent sends. */
  private async _keysOf(native: HttpClient, signal: AbortSignal): Promise<SkebbyKeys> {
    if (this._keys !== undefined) {
      return this._keys;
    }
    const login = (this._login ??= this._loginOf(native, signal));
    try {
      return await login;
    } finally {
      if (this._login === login) {
        this._login = undefined;
      }
    }
  }

  /**
   * Takes the user key and the access token from `GET /token` (`USER_KEY;ACCESS_TOKEN`) and keeps
   * them; they never expire.
   * @throws {SmsProviderError} for an answer without both.
   */
  private async _loginOf(native: HttpClient, signal: AbortSignal): Promise<SkebbyKeys> {
    const { body } = await native.get('token', { signal, retry: false });
    const [userKey, accessToken, ...rest] = (this._textOf(body) ?? '').split(';');
    if (
      userKey === undefined ||
      accessToken === undefined ||
      rest.length > 0 ||
      userKey.trim() === '' ||
      accessToken.trim() === ''
    ) {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const keys: SkebbyKeys = { userKey: userKey.trim(), accessToken: accessToken.trim() };
    this._keys = keys;
    return keys;
  }

  /**
   * What the API cannot take, refused before the call; answers the sender.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms, type: SmsSkebbyMessageType): WireSender | undefined {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The API sends a text; it has no templates.
      refuse('template');
    }
    const counted = wire.counted;
    if (counted !== undefined) {
      const isLong =
        counted.units > MAX_UNITS[counted.encoding] ||
        counted.segments > SMS_SKEBBY_MAX_PARTS ||
        // Basic (SI) messages are one part.
        (type === 'SI' && counted.segments > 1);
      if (isLong) {
        refuse('text');
      }
    }
    const { from } = wire;
    if (from !== undefined && type !== 'GP') {
      // Only Classic+ takes a sender; Classic and Basic need an empty one.
      refuse('from');
    }
    return from;
  }

  /** The body of `POST /sms`: one order to every recipient. */
  private _requestOf(
    wire: WireSms,
    type: SmsSkebbyMessageType,
    from: WireSender | undefined,
  ): Record<string, unknown> {
    const { sendAt, validityMs, reference } = wire;
    return {
      message_type: type,
      message: wire.text ?? '',
      recipient: [...wire.to],
      ...(from === undefined ? {} : { sender: from.value }),
      encoding: wire.counted?.encoding === 'ucs-2' ? 'ucs2' : 'gsm',
      max_fragments: SMS_SKEBBY_MAX_PARTS,
      // A text too long is refused by Skebby, never cut.
      truncate: false,
      ...(sendAt === undefined
        ? {}
        : {
            scheduled_delivery_time: this._timeOf(sendAt),
            scheduled_delivery_timezone: 'UTC',
          }),
      ...(validityMs === undefined
        ? {}
        : { validity_period_min: Math.max(Math.ceil(validityMs / MINUTE_MS), 1) }),
      ...(reference === undefined || reference.length > MAX_CAMPAIGN
        ? {}
        : { campaign_name: reference }),
    };
  }

  /** A time in Skebby's `yyyyMMddHHmmss`, in UTC (`scheduled_delivery_timezone`). */
  private _timeOf(at: Date): string {
    return at.toISOString().slice(0, 19).replace(/[-T:]/g, '');
  }

  /** The fields of the query of a report sent by `GET`, each once (the first value). */
  private _queryOf(url: string | undefined): Readonly<Record<string, string>> {
    const fields: Record<string, string> = {};
    if (url === undefined) {
      return fields;
    }
    for (const [key, value] of new URL(url, 'http://report.invalid').searchParams) {
      if (!Object.hasOwn(fields, key)) {
        fields[key] = value;
      }
    }
    return fields;
  }

  /** Whether the options gave the user key and the access token themselves. */
  private _hasGivenKeys(): boolean {
    const { userKey, accessToken } = this.resolved();
    return this._isGiven(userKey) && this._isGiven(accessToken);
  }

  /** Whether an option holds a value. */
  private _isGiven(value: string | undefined): value is string {
    return value !== undefined && value.trim() !== '';
  }

  /** A number of a report in E.164 (`+39...`, `0039...` or `39...`). */
  private _e164Of(value: string): string {
    const digits = value.replace(/\D/g, '');
    return `+${digits.startsWith('00') ? digits.slice(2) : digits}`;
  }

  /** A text, a number or bytes as a trimmed string; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
    const text =
      typeof value === 'string'
        ? value
        : value instanceof Uint8Array
          ? DECODER.decode(value)
          : undefined;
    return text === undefined || text.trim() === '' ? undefined : text.trim();
  }
}
