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
import { SMS_MSG91_BASE_URL, SmsMsg91Config, type SmsMsg91Options } from './config/msg91.config.ts';

/** The status codes of MSG91's delivery reports (Webhook (New), `status`). */
const MSG91_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  '0': 'sent',
  '1': 'delivered',
  '2': 'failed',
  '9': 'rejected', // NDNC: the recipient is on the do-not-call list (promotional SMS)
  '16': 'rejected',
  '25': 'rejected',
  '17': 'rejected', // a blocked number
  '20': 'rejected', // a blocked country code
};

/** The setup of `SmsMsg91`: `.configure(...)`, `.attach()`. */
export class SmsMsg91Setup extends SmsSetup<SmsMsg91, SmsMsg91Options> {}

/** The answer of `POST /api/v5/flow`: `type` `success` with the request id in `message`. */
interface Msg91Answer {
  readonly type?: unknown;
  readonly message?: unknown;
  readonly code?: unknown;
}

/** How far ahead `schtime` may be: three weeks (code 606 beyond). */
const MAX_SCHEDULE_MS = 21 * 24 * 60 * 60 * 1000;

/** India Standard Time, UTC+05:30 all year: the clock of `schtime`. */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** A `CRQID`: letters, digits, `_`, `.` and `-`, at most 80. */
const CRQID = /^[A-Za-z0-9_.-]{1,80}$/;

/** The key of a recipient's number; a template variable cannot take it. */
const MOBILES = 'mobiles';

/** A time with its zone (`Z` or `+05:30`), which `Date` reads the same on every machine. */
const ZONED = /(Z|[+-]\d{2}:?\d{2})$/;

/**
 * MSG91's API error codes (the `code` of an error answer).
 * @see https://msg91.com/help/what-are-the-reason-for-error-codes-received-under-the-api-failed
 */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  '101': SmsInvalidNumberError, // no mobile number
  '102': SmsRejectedError, // no message
  '104': SmsAuthenticationError, // no user name
  '105': SmsAuthenticationError, // no password
  '201': SmsAuthenticationError, // a wrong user name or password
  '202': SmsInvalidNumberError, // an invalid mobile number
  '203': SmsAuthenticationError, // an invalid sender id, or no DLT entity id
  '204': SmsAuthenticationError, // the auth key may not send SMS
  '207': SmsAuthenticationError, // an invalid auth key
  '208': SmsAuthenticationError, // the IP address is blacklisted
  '209': SmsAuthenticationError, // no default route
  '210': SmsAuthenticationError, // no route could be set
  '211': SmsRejectedError, // no DLT template id
  '301': SmsQuotaError, // not enough balance
  '302': SmsQuotaError, // the account expired
  '303': SmsAuthenticationError, // the account is banned
  '306': SmsUnavailableError, // the route is unavailable now
  '307': SmsRejectedError, // a wrong schedule time
  '308': SmsRejectedError, // a campaign name over 32 characters
  '309': SmsRejectedError, // a group of another account
  '310': SmsRejectedError, // a message too long
  '311': SmsRejectedError, // the same content to the same number within 10 seconds
  '400': SmsRejectedError, // a template id missing, wrong or archived
  '401': SmsAuthenticationError, // the flow is not approved yet
  '402': SmsRejectedError, // hard-blocked keywords
  '403': SmsAuthenticationError, // the flow is disabled
  '407': SmsRejectedError, // an international number blocked
  '418': SmsAuthenticationError, // the IP address is not whitelisted
  '421': SmsAuthenticationError, // the service is terminated
  '506': SmsProviderError, // an internal error
  '601': SmsProviderError, // an internal error
  '602': SmsAuthenticationError, // the route is disabled
  '603': SmsAuthenticationError, // the sender id is blacklisted
  '604': SmsInvalidNumberError, // no valid number
  '606': SmsRejectedError, // a schedule more than three weeks ahead
  '607': SmsRejectedError, // no campaign name
  '608': SmsRejectedError, // a schedule time in the past
};

/**
 * MSG91 over its Flow API (`POST /api/v5/flow`), through `HttpClient` of `@leyyo/http`, without
 * an SDK: the auth key in the `authkey` header, one request with every recipient and the values
 * of the template's variables. `SmsMsg91.configure(SMS_MSG91_CONFIG)` reads `SMS_MSG91_*`,
 * `.configure({ authKey })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`).
 *
 * The Flow API sends approved (DLT) templates only: texts are refused, as is a validity; tags are
 * dropped. MSG91 answers one request id for the whole sending and no result per recipient.
 * Opening makes no call.
 */
export class SmsMsg91 extends SmsBase<HttpClient, SmsMsg91Options> {
  /** The setup of an MSG91 connection; `main` without a name. */
  static create(name?: string): SmsMsg91Setup {
    return new SmsMsg91Setup(
      name,
      (settings, n, _library, hooks) => new SmsMsg91(n, settings, hooks),
      SmsMsg91Config,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsMsg91Options, SmsMsg91Options>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('msg91', name, settings, undefined, hooks);
  }

  /**
   * A delivery report of the SMS "Webhook (New)" (`On Report Received`, JSON, one object per
   * recipient; a list of them is read too), checked by the secret of its address (`reportSecret`,
   * the query parameter `secret`), since MSG91 signs no report. The `messageId` is `requestId`
   * (the request id of a send); `failureReason` is the reason.
   * @see https://msg91.com/help/webhook-new/how-to-receive-sms-delivery-reports-via-webhook-new
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    let parsed: unknown;
    try {
      parsed = JSON.parse(wire.body);
    } catch {
      throw this.refuseReport('a body that is no JSON');
    }
    const items: readonly unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    if (items.some((i) => typeof i !== 'object' || i === null || Array.isArray(i))) {
      throw this.refuseReport('a body that is no report');
    }
    return items.flatMap((i): SmsReport[] => this._reportOf(i as Record<string, unknown>));
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsMsg91Options): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.msg91.missing-auth-key`.
   */
  protected open(): Promise<HttpClient> {
    const { authKey, baseUrl, callTimeoutMs } = this.resolved();
    if (typeof authKey !== 'string' || authKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.msg91.missing-auth-key',
        'An MSG91 connection needs the auth key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'MSG91 takes the auth key of the account in the authkey header of every call; it is made in the API section of the MSG91 panel.',
          fix: 'Give SMS_MSG91_AUTH_KEY (an auth key that may send SMS).',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'msg91',
        baseUrl: baseUrl ?? SMS_MSG91_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ authkey: authKey }),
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
    const { body } = await native.post<Msg91Answer | undefined>('api/v5/flow', this._bodyOf(wire), {
      headers: { accept: 'application/json' },
      signal,
      retry: false,
    });
    const requestId = body?.message;
    if (body?.type === 'error') {
      // An error inside a 200: the whole request was refused.
      const code = this._codeOf(body);
      const cls = (code === undefined ? undefined : CODES[code]) ?? SmsRejectedError;
      throw new cls({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        ...(code === undefined ? {} : { reason: code }),
      });
    }
    if (body?.type !== 'success' || typeof requestId !== 'string' || requestId === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return { batchId: requestId, results: wire.to.map((to) => ({ to, isAccepted: true })) };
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
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /**
   * What the Flow API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template === undefined) {
      // The Flow API sends approved (DLT) templates only.
      refuse('text');
    }
    if (wire.template?.data !== undefined && Object.hasOwn(wire.template.data, MOBILES)) {
      // The variables share the recipient's object with its number.
      refuse('template');
    }
    if (wire.validityMs !== undefined) {
      refuse('validity');
    }
    if (wire.sendAt !== undefined && wire.sendAt.getTime() - Date.now() > MAX_SCHEDULE_MS) {
      refuse('send-at');
    }
  }

  /** The body of `POST /api/v5/flow`: the template, and every recipient with its values. */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { template, from, sendAt, reference } = wire;
    const data = template?.data ?? {};
    return {
      template_id: template?.id,
      ...(from === undefined ? {} : { sender: this._numberOf(from.value) }),
      ...(sendAt === undefined ? {} : { schtime: this._ist(sendAt) }),
      ...(reference !== undefined && CRQID.test(reference) ? { CRQID: reference } : {}),
      // Errors in the answer of the call, not only in the reports.
      realTimeResponse: '1',
      recipients: wire.to.map((to) => ({ ...data, [MOBILES]: this._numberOf(to) })),
    };
  }

  /** One report of the webhook; none without a request id. */
  private _reportOf(item: Record<string, unknown>): SmsReport[] {
    const messageId = this._textOf(item, 'requestId');
    const providerStatus = this._textOf(item, 'status') ?? '';
    if (messageId === undefined) {
      return [];
    }
    const status = MSG91_STATUSES[providerStatus] ?? 'unknown';
    const to = this._textOf(item, 'telNum');
    const reason =
      this._textOf(item, 'failureReason') ??
      this._textOf(item, 'upperCaseEventName') ??
      providerStatus;
    const at = this._timeOf(this._textOf(item, 'deliveryTime'));
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to: to.startsWith('+') ? to : `+${to}` }),
        status,
        providerStatus,
        ...(status === 'delivered' || status === 'sent' ? {} : { reason }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /** A field of a report as text (a number too); `undefined` for none or an empty one. */
  private _textOf(item: Record<string, unknown>, key: string): string | undefined {
    const value = item[key];
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text !== '' ? text : undefined;
  }

  /** A time of a report in ISO 8601 (UTC); none for one without its zone. */
  private _timeOf(time: string | undefined): string | undefined {
    if (time === undefined || !ZONED.test(time)) {
      return undefined;
    }
    const at = new Date(time);
    return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
  }

  /** The `code` of an error answer, as text. */
  private _codeOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null || !('code' in answer)) {
      return undefined;
    }
    const { code } = answer;
    if (typeof code === 'number') {
      return String(code);
    }
    return typeof code === 'string' && code !== '' ? code : undefined;
  }

  /** A number or a sender as MSG91 writes it: without `+`. */
  private _numberOf(value: string): string {
    return value.startsWith('+') ? value.slice(1) : value;
  }

  /** `schtime`: the wall clock of India (UTC+05:30), `YYYY-MM-DD HH:MM:SS`. */
  private _ist(date: Date): string {
    return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ');
  }
}
