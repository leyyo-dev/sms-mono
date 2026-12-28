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
  SMS_KALEYRA_BASE_URLS,
  SmsKaleyraConfig,
  type SmsKaleyraOptions,
} from './config/kaleyra.config.ts';

/** The setup of `SmsKaleyra`: `.configure(...)`, `.attach()`. */
export class SmsKaleyraSetup extends SmsSetup<SmsKaleyra, SmsKaleyraOptions> {}

/** One recipient of Kaleyra's answer: its message id and its number. */
interface KaleyraRecipient {
  readonly message_id?: unknown;
  readonly recipient?: unknown;
}

/** The answer of `POST /v1/{SID}/messages`, or its error answer (`code`, `message`, `error`). */
interface KaleyraAnswer {
  readonly id?: unknown;
  readonly data?: readonly KaleyraRecipient[] | null;
  readonly code?: unknown;
}

/** The pods of Kaleyra.io. */
const REGIONS: readonly string[] = Object.keys(SMS_KALEYRA_BASE_URLS);

/** The longest text Kaleyra takes: 4,000 characters (`E401`). */
const MAX_TEXT = 4000;

/** How far ahead `time` may be: three months (`E402`), counted as 90 days. */
const MAX_SCHEDULE_MS = 90 * 24 * 60 * 60 * 1000;

/** The most recipients of one message per route (`E404`, `E405`, `E414`). */
const MAX_RECIPIENTS: Readonly<Record<string, number>> = { OTP: 1, TXN: 100, MKT: 5000 };

/** The most recipients of one message of another route: MKT's 5,000. */
const MAX_RECIPIENTS_DEFAULT = 5000;

/** The longest value of `template_data`: 30 characters. */
const MAX_TEMPLATE_VALUE = 30;

/** The longest entry of `ref_custom`: 50 characters. */
const MAX_REFERENCE = 50;

/** A time with its zone (`Z` or `+00:00`), which `Date` reads the same on every machine. */
const ZONED = /(Z|[+-]\d{2}:?\d{2})$/;

/** The reason of a recipient that the answer does not list. */
const NOT_ANSWERED = 'not-answered';

/**
 * Kaleyra's error codes (the `code` of an error answer).
 * @see https://developers.kaleyra.io/docs/sms-error-codes
 */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  E106: SmsRejectedError, // an improper callback object
  E107: SmsRejectedError, // a callback method other than GET and POST
  E110: SmsQuotaError, // a low balance
  E401: SmsRejectedError, // a text over 4,000 characters
  E402: SmsRejectedError, // a schedule under 5 (15) minutes or over 3 months ahead
  E404: SmsRejectedError, // OTP to more than one number
  E405: SmsRejectedError, // TXN to more than 100 numbers
  E413: SmsRejectedError, // a missing body, sender or to; an invalid input
  E414: SmsRejectedError, // MKT to more than 5,000 numbers
  E418: SmsAuthenticationError, // a sender id the account does not have
  E425: SmsRejectedError, // a wrong channel
  E601: SmsRejectedError, // a missing body
  E604: SmsRejectedError, // a wrong unicode
  E606: SmsRejectedError, // a wrong flash
  E607: SmsRejectedError, // a campaign name that is not alphanumeric
  E622: SmsRejectedError, // a wrong type
  E907: SmsInvalidNumberError, // no recipient
};

/**
 * The statuses of Kaleyra's callbacks (`status`, any case).
 * @see https://developers.kaleyra.io/docs/sms-status-and-status-trace-codes
 */
const KALEYRA_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  DELIVERED: 'delivered',
  SENT: 'sent',
  'SENT - NO DLR': 'sent',
  SUBMITTED: 'sent',
  'NOT-SENT': 'rejected',
  UNDELIVERED: 'failed',
  FAILED: 'failed',
};

/**
 * Kaleyra.io over its SMS API (`POST /v1/{SID}/messages`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: the API key in the `api-key` header, one JSON request with every
 * recipient in `to`. `SmsKaleyra.configure(SMS_KALEYRA_CONFIG)` reads `SMS_KALEYRA_*`,
 * `.configure({ sid, apiKey, region })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Kaleyra answers a message id per recipient; a recipient the answer does not list is refused.
 * Templates go to the IN pod only; a validity is refused, tags are dropped. Opening makes no call.
 */
export class SmsKaleyra extends SmsBase<HttpClient, SmsKaleyraOptions> {
  /** The setup of a Kaleyra connection; `main` without a name. */
  static create(name?: string): SmsKaleyraSetup {
    return new SmsKaleyraSetup(
      name,
      (settings, n, _library, hooks) => new SmsKaleyra(n, settings, hooks),
      SmsKaleyraConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsKaleyraOptions, SmsKaleyraOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('kaleyra', name, settings, undefined, hooks);
  }

  /**
   * The callbacks of a callback profile: a JSON body (one object or a list), a form body, or the
   * query of a `GET`, with the variables the profile picked (`message_id`, `recipient`, `status`,
   * `status_trace`, `description`, `status_time`). Checked by the secret of the address
   * (`reportSecret`, the query parameter `secret`), since Kaleyra signs no callback.
   * @see https://developers.kaleyra.io/docs/sms-api-callback-request-using-callback-profiles
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    return this._itemsOf(wire).flatMap((i): SmsReport[] => this._reportOf(i));
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the region's is the provider's `https` address.
   */
  protected override transportOf(options: SmsKaleyraOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.kaleyra.missing-credentials`,
   * `leyyo.sms.kaleyra.invalid-region`.
   */
  protected open(): Promise<HttpClient> {
    const { sid, apiKey, region, baseUrl, callTimeoutMs } = this.resolved();
    if (!this._isGiven(sid) || !this._isGiven(apiKey)) {
      throw new DeveloperError(
        'leyyo.sms.kaleyra.missing-credentials',
        'A Kaleyra connection needs the SID of the account and an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Kaleyra.io takes the SID of the account in the path of every call and an API key in the api-key header; both are under Developers, API keys of the Kaleyra.io panel.',
          fix: 'Give SMS_KALEYRA_SID and SMS_KALEYRA_API_KEY.',
        },
      );
    }
    const pod = region ?? 'sg';
    if (!REGIONS.includes(pod)) {
      throw new DeveloperError(
        'leyyo.sms.kaleyra.invalid-region',
        'The region of a Kaleyra connection is sg, in or eu',
        {
          connection: this.name,
          driver: this.tech,
          region: pod,
          hint: 'The region picks the pod of the account: sg is api.kaleyra.io, in api.in.kaleyra.io, eu api.eu.kaleyra.io.',
          fix: 'Give SMS_KALEYRA_REGION=sg, in or eu (the pod the account was made in).',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'kaleyra',
        baseUrl: baseUrl ?? SMS_KALEYRA_BASE_URLS[pod],
        // A third party: no correlation id, no baggage; only its own key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ 'api-key': apiKey }),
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
    const { sid } = this.resolved();
    const { body } = await native.post<KaleyraAnswer | undefined>(
      `v1/${encodeURIComponent(sid)}/messages`,
      this._bodyOf(wire),
      { headers: { accept: 'application/json' }, signal, retry: false },
    );
    const id = body?.id;
    if (typeof id !== 'string' || id === '') {
      // An error inside a 200 carries its code; anything else is no answer of the API.
      const code = this._codeOf(body);
      if (code === undefined) {
        throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
      }
      const cls = CODES[code] ?? SmsRejectedError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason: code });
    }
    const answered = Array.isArray(body?.data) ? body.data : [];
    if (answered.length === 0) {
      // No list of recipients: the request was taken as a whole.
      return { batchId: id, results: wire.to.map((to) => ({ to, isAccepted: true })) };
    }
    const results = wire.to.map((to, i) =>
      this._resultOf(to, this._recipientFor(answered, to, i, wire.to.length)),
    );
    if (results.every((r) => !r.isAccepted)) {
      throw new SmsRejectedError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        reason: NOT_ANSWERED,
      });
    }
    return { batchId: id, results };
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
   * What the SMS API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    const { region, messageType } = this.resolved();
    if (wire.from === undefined) {
      // `sender` is mandatory; Kaleyra has no default sender.
      refuse('from');
    }
    const limit = MAX_RECIPIENTS[messageType?.toUpperCase() ?? ''] ?? MAX_RECIPIENTS_DEFAULT;
    if (wire.to.length > limit) {
      refuse('to');
    }
    if (wire.text !== undefined && wire.text.length > MAX_TEXT) {
      refuse('text');
    }
    if (wire.template !== undefined) {
      // Only the IN pod sends templates through the API; a value takes at most 30 characters.
      const values = Object.values(wire.template.data ?? {});
      if (region !== 'in' || values.some((v) => v.length > MAX_TEMPLATE_VALUE)) {
        refuse('template');
      }
    }
    if (wire.validityMs !== undefined) {
      refuse('validity');
    }
    if (wire.sendAt !== undefined && wire.sendAt.getTime() - Date.now() > MAX_SCHEDULE_MS) {
      refuse('send-at');
    }
  }

  /** The JSON body of `POST /v1/{SID}/messages`. */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { messageType, callbackProfileId } = this.resolved();
    const { from, text, template, counted, sendAt, reference } = wire;
    return this._defined({
      to: wire.to.join(','),
      sender: from?.value,
      type: messageType,
      body: text,
      // Kaleyra picks the encoding itself (`AUTO`) unless the text needs Unicode.
      unicode: counted?.encoding === 'ucs-2' ? '1' : undefined,
      template_id: template?.id,
      template_data: template?.data,
      // `YYYY-MM-DDTHH:MM:SS+HH:MM`, in UTC.
      time:
        sendAt === undefined
          ? undefined
          : `${new Date(Math.ceil(sendAt.getTime() / 1000) * 1000).toISOString().slice(0, 19)}+00:00`,
      ref_custom:
        reference !== undefined && reference.length <= MAX_REFERENCE ? [reference] : undefined,
      callback_profile_id: callbackProfileId,
    });
  }

  /**
   * The answered recipient of a number: by its digits (Kaleyra may leave out `+`), else at its
   * position when the answer lists every recipient.
   */
  private _recipientFor(
    answered: readonly KaleyraRecipient[],
    to: string,
    index: number,
    count: number,
  ): KaleyraRecipient | undefined {
    const digits = this._digitsOf(to);
    const found = answered.find((r) => {
      const recipient = typeof r.recipient === 'string' ? this._digitsOf(r.recipient) : '';
      return recipient !== '' && (recipient === digits || digits.endsWith(recipient));
    });
    return found ?? (answered.length === count ? answered[index] : undefined);
  }

  /** The result of one recipient: its message id, or refused when the answer does not list it. */
  private _resultOf(to: string, answered: KaleyraRecipient | undefined): SmsRecipientResult {
    if (answered === undefined) {
      return { to, isAccepted: false, reason: NOT_ANSWERED };
    }
    const id = answered.message_id;
    return {
      to,
      isAccepted: true,
      ...(typeof id === 'string' && id !== '' ? { messageId: id } : {}),
    };
  }

  /** The callbacks of a report: JSON objects, a form, or the query of a `GET`. */
  private _itemsOf(wire: WireReport): readonly Readonly<Record<string, unknown>>[] {
    const body = wire.body.trim();
    if (body.startsWith('{') || body.startsWith('[')) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        throw this.refuseReport('a body that is no JSON');
      }
      const items: readonly unknown[] = Array.isArray(parsed) ? parsed : [parsed];
      if (items.some((i) => typeof i !== 'object' || i === null || Array.isArray(i))) {
        throw this.refuseReport('a body that is no callback');
      }
      return items as readonly Readonly<Record<string, unknown>>[];
    }
    if (body !== '') {
      return [this.reportFormOf(wire)];
    }
    const query = new URL(wire.url ?? '', 'http://report.invalid').searchParams;
    return [Object.fromEntries(query)];
  }

  /** One report of a callback; none without a message id. */
  private _reportOf(item: Readonly<Record<string, unknown>>): SmsReport[] {
    const messageId = this._textOf(item, 'message_id') ?? this._textOf(item, 'id');
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = this._textOf(item, 'status') ?? '';
    const trace = this._textOf(item, 'status_trace');
    const status = this._statusOf(providerStatus, trace);
    const reason = trace ?? this._textOf(item, 'description') ?? providerStatus;
    const to = this._textOf(item, 'recipient');
    const at = this._timeOf(this._textOf(item, 'status_time'));
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to: to.startsWith('+') ? to : `+${to}` }),
        status,
        providerStatus,
        ...(status === 'delivered' || status === 'sent' || reason === '' ? {} : { reason }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /** The status of a callback: by `status` (any case), `expired` for a failure that expired. */
  private _statusOf(providerStatus: string, trace: string | undefined): SmsReportStatus {
    const named = KALEYRA_STATUSES[providerStatus.toUpperCase()] ?? 'unknown';
    return named === 'failed' && trace?.toUpperCase() === 'EXPIRED' ? 'expired' : named;
  }

  /** A field of a callback as text (a number too); `undefined` for none or an empty one. */
  private _textOf(item: Readonly<Record<string, unknown>>, key: string): string | undefined {
    const value = item[key];
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }

  /** A time of a callback (`2023-04-05 08:55:50+00:00`) in ISO 8601; none without its zone. */
  private _timeOf(time: string | undefined): string | undefined {
    if (time === undefined || !ZONED.test(time)) {
      return undefined;
    }
    const at = new Date(time.replace(' ', 'T'));
    return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
  }

  /** The `code` of an error answer (`E413`). */
  private _codeOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null || !('code' in answer)) {
      return undefined;
    }
    const { code } = answer;
    return typeof code === 'string' && code !== '' ? code : undefined;
  }

  /** The digits of a number. */
  private _digitsOf(value: string): string {
    return value.replace(/\D/g, '');
  }

  /** Whether an option holds a value other than blanks. */
  private _isGiven(value: string | undefined): boolean {
    return typeof value === 'string' && value.trim() !== '';
  }

  /** The fields that are given. */
  private _defined(fields: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }
}
