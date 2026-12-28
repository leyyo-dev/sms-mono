import { randomBytes } from 'node:crypto';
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
  type WireSender,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_ASPSMS_BASE_URL,
  SmsAspsmsConfig,
  type SmsAspsmsOptions,
} from './config/aspsms.config.ts';

/** The setup of `SmsAspsms`: `.configure(...)`, `.attach()`. */
export class SmsAspsmsSetup extends SmsSetup<SmsAspsms, SmsAspsmsOptions> {}

/** The most recipients of one request. */
export const SMS_ASPSMS_MAX_RECIPIENTS = 1000;

/** The most parts of a text: 9 (1377 GSM-7 characters, 603 of a Unicode text). */
export const SMS_ASPSMS_MAX_PARTS = 9;

/** The longest notification address, the driver's fields included. */
const MAX_CALLBACK_LENGTH = 200;

/** The bytes of a transaction id (20 hex digits). */
const TRANSACTION_ID_BYTES = 10;

/**
 * What the driver appends to the callback address: the tags ASPSMS fills in. ASPSMS also appends
 * the transaction id to an address, so the last field stays empty for it and no other is spoilt.
 */
const CALLBACK_FIELDS = 'TRN=<TRN>&RCPNT=<RCPNT>&DST=<DST>&RSN=<RSN>&DSCTSUTC=<DSCTSUTC>&ID=';

/** A tag ASPSMS did not fill in. */
const UNFILLED = /^<\w+>$/;

/** An ISO 8601 time of a notification; the `+` of an offset may come as a space. */
const ISO_TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[ +-]\d{2}:\d{2})?$/;

/** The `StatusCode` of an accepted request. */
const OK = '1';

/** ASPSMS's status codes (`ListAllStatusCodes`) that a text message or a credit query may get. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '2': SmsUnavailableError, // connect failed
  '3': SmsAuthenticationError, // authorization failed
  '5': SmsQuotaError, // not enough credits
  '6': SmsTimeoutError, // time out
  '7': SmsProviderError, // transmission error
  '8': SmsAuthenticationError, // an invalid userkey
  '9': SmsAuthenticationError, // an invalid password
  '10': SmsRejectedError, // an invalid originator
  '11': SmsRejectedError, // invalid message data
  '17': SmsRejectedError, // an invalid address of the buffered notification
  '18': SmsRejectedError, // an invalid address of the delivery notification
  '19': SmsRejectedError, // an invalid address of the non-delivery notification
  '20': SmsInvalidNumberError, // no recipient
  '22': SmsRejectedError, // an invalid deferred delivery time
  '23': SmsRejectedError, // no transaction reference number
  '24': SmsUnavailableError, // the service is temporarily not available
  '25': SmsAuthenticationError, // user access denied
  '29': SmsAuthenticationError, // the authorization of the originator is pending
  '30': SmsAuthenticationError, // the originator is not authorized
  '33': SmsAuthenticationError, // the authorization of the notification recipient is pending
  '34': SmsAuthenticationError, // the notification recipient is not authorized
  '40': SmsRejectedError, // the message is too long
};

/** The delivery statuses of a notification (`<DST>`). */
const ASPSMS_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  '0': 'delivered',
  // Buffered: the network tries for up to 24 hours, then a final status follows.
  '1': 'sent',
  '2': 'failed',
};

/** Decodes an answer that came as bytes (a content type that is no text). */
const DECODER = new TextDecoder();

/**
 * ASPSMS over its JSON API (`POST /SendTextSMS`), through `HttpClient` of `@leyyo/http`, without
 * an SDK: one request to every recipient, the userkey and the password of the account in its
 * body. `SmsAspsms.configure(SMS_ASPSMS_CONFIG)` reads `SMS_ASPSMS_*`,
 * `.configure({ userKey, password, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * ASPSMS answers one status for the whole request and no id: the driver gives every recipient a
 * transaction id of its own, the `messageId` of its result and of its delivery notifications.
 * Templates and a validity are refused, a reference and tags dropped; a sender is required.
 * Opening makes no call; `ping` reads the credits of the account.
 */
export class SmsAspsms extends SmsBase<HttpClient, SmsAspsmsOptions> {
  /** The setup of an ASPSMS connection; `main` without a name. */
  static create(name?: string): SmsAspsmsSetup {
    return new SmsAspsmsSetup(
      name,
      (settings, n, _library, hooks) => new SmsAspsms(n, settings, hooks),
      SmsAspsmsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsAspsmsOptions, SmsAspsmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('aspsms', name, settings, undefined, hooks);
  }

  /**
   * A delivery notification: a call of the callback address with the fields the driver put into
   * its query, checked by the secret of the address (`reportSecret`, the query parameter
   * `secret`), since ASPSMS signs no notification. The `messageId` is the transaction id of the
   * recipient. One report per call.
   * @see https://json.aspsms.com
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const query = new URL(wire.url ?? '', 'http://report.invalid').searchParams;
    const fieldOf = (name: string): string | undefined => {
      const value = query.get(name)?.trim() ?? '';
      return value === '' || UNFILLED.test(value) ? undefined : value;
    };
    const messageId = fieldOf('TRN') ?? fieldOf('ID');
    if (messageId === undefined) {
      return [];
    }
    const providerStatus = fieldOf('DST') ?? '';
    const status = ASPSMS_STATUSES[providerStatus] ?? 'unknown';
    const to = this._e164Of(fieldOf('RCPNT'));
    const reason = fieldOf('RSN');
    const at = this._timeOf(fieldOf('DSCTSUTC'));
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to }),
        status,
        providerStatus,
        ...(status !== 'failed' || reason === undefined ? {} : { reason }),
        ...(at === undefined ? {} : { at }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsAspsmsOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.aspsms.missing-credentials`,
   * `leyyo.sms.aspsms.long-callback-url`.
   */
  protected open(): Promise<HttpClient> {
    const { userKey, password, baseUrl, callTimeoutMs } = this.resolved();
    if (!userKey || userKey.trim() === '' || !password || password.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.aspsms.missing-credentials',
        'An ASPSMS connection needs the userkey and the password of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'ASPSMS takes the userkey and the API password of the account in the body of every call.',
          fix: 'Give SMS_ASPSMS_USER_KEY and SMS_ASPSMS_PASSWORD.',
        },
      );
    }
    const length = this._callbackUrl()?.length ?? 0;
    if (length > MAX_CALLBACK_LENGTH) {
      throw new DeveloperError(
        'leyyo.sms.aspsms.long-callback-url',
        'The callback address of an ASPSMS connection is too long',
        {
          connection: this.name,
          driver: this.tech,
          length,
          maxLength: MAX_CALLBACK_LENGTH,
          hint: 'ASPSMS takes a notification address of at most 200 characters, and the driver appends the fields it reads to the given one.',
          fix: `Give a callbackUrl (SMS_ASPSMS_CALLBACK_URL) of at most ${String(MAX_CALLBACK_LENGTH - CALLBACK_FIELDS.length - 1)} characters, its secret included.`,
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'aspsms',
        baseUrl: baseUrl ?? SMS_ASPSMS_BASE_URL,
        // A third party: no correlation id, no baggage; the credentials go in the body.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: false,
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  /**
   * Reads the credits of the account (`POST /CheckCredits`), which proves the credentials; it
   * sends nothing.
   */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const { body } = await native.post('CheckCredits', this._credentials(), {
      signal,
      retry: false,
    });
    this._assertOk(body, 'ping');
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const from = this._check(wire);
    const recipients = wire.to.map((to) => ({
      to,
      messageId: randomBytes(TRANSACTION_ID_BYTES).toString('hex'),
    }));
    const { body } = await native.post(
      'SendTextSMS',
      {
        ...this._credentials(),
        ...this._fieldsOf(wire, from),
        Recipients: recipients.map((r) => `${r.to}:${r.messageId}`),
      },
      { signal, retry: false },
    );
    this._assertOk(body, 'send');
    return { results: recipients.map((r) => ({ ...r, isAccepted: true })) };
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

  /** ASPSMS's `StatusCode` of an error answer, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined || CODES[code] === undefined ? undefined : code;
  }

  /**
   * What the API cannot take, refused before the call; answers the sender.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): WireSender {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The JSON API has no templates; the text is sent as it is.
      refuse('template');
    }
    if ((wire.counted?.segments ?? 0) > SMS_ASPSMS_MAX_PARTS) {
      refuse('text');
    }
    if (wire.to.length > SMS_ASPSMS_MAX_RECIPIENTS) {
      refuse('to');
    }
    if (wire.validityMs !== undefined) {
      // A text message has no validity (only a token has one).
      refuse('validity');
    }
    const { from } = wire;
    // An originator is a phone number or a name; ASPSMS documents no default and no short code.
    return from === undefined || from.kind === 'short-code' ? refuse('from') : from;
  }

  /** The fields of `SendTextSMS` besides the credentials and the recipients. */
  private _fieldsOf(wire: WireSms, from: WireSender): Record<string, unknown> {
    const { affiliateId } = this.resolved();
    const { sendAt } = wire;
    const callbackUrl = this._callbackUrl();
    return {
      Originator: from.value,
      MessageText: wire.text ?? '',
      // ASPSMS picks the encoding from the text; forcing GSM-7 would spoil a Unicode one.
      ForceGSM7bit: false,
      ...(sendAt === undefined ? {} : { DeferredDeliveryTime: this._stampOf(sendAt) }),
      ...(callbackUrl === undefined
        ? {}
        : {
            URLBufferedMessageNotification: callbackUrl,
            URLDeliveryNotification: callbackUrl,
            URLNonDeliveryNotification: callbackUrl,
          }),
      ...(affiliateId === undefined ? {} : { AffiliateID: affiliateId }),
    };
  }

  /**
   * A time as `YYYY-MM-DDTHH:MM:SSZ`: the documented format has no milliseconds, so it is rounded
   * up to the second, never early.
   */
  private _stampOf(time: Date): string {
    const seconds = new Date(Math.ceil(time.getTime() / 1000) * 1000);
    return `${seconds.toISOString().slice(0, 19)}Z`;
  }

  /** The callback address with the fields the driver reads from its notifications. */
  private _callbackUrl(): string | undefined {
    const { callbackUrl } = this.resolved();
    return callbackUrl === undefined
      ? undefined
      : `${callbackUrl}${callbackUrl.includes('?') ? '&' : '?'}${CALLBACK_FIELDS}`;
  }

  /** The credentials, which every call carries in its body. */
  private _credentials(): Record<string, string> {
    const { userKey, password } = this.resolved();
    return { UserName: userKey, Password: password };
  }

  /**
   * Checks the `StatusCode` of a `200`.
   * @throws {SmsProviderError} for an unknown code or none; else the class of the code.
   */
  private _assertOk(body: unknown, op: string): void {
    const code = this._codeOf(body);
    if (code === OK) {
      return;
    }
    const cls = (code === undefined ? undefined : CODES[code]) ?? SmsProviderError;
    throw new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: code }),
    });
  }

  /** The `StatusCode` of an answer; ASPSMS sends its JSON as `text/html`. */
  private _codeOf(body: unknown): string | undefined {
    let value = body;
    if (value instanceof Uint8Array) {
      value = DECODER.decode(value);
    }
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        return undefined;
      }
    }
    if (typeof value !== 'object' || value === null || !('StatusCode' in value)) {
      return undefined;
    }
    const code = value.StatusCode;
    const text = typeof code === 'number' ? String(code) : typeof code === 'string' ? code : '';
    return /^\d+$/.test(text) ? text : undefined;
  }

  /** The number of a notification in E.164; `undefined` for one without its country code. */
  private _e164Of(value: string | undefined): string | undefined {
    const digits = value?.replace(/\D/g, '').replace(/^00/, '') ?? '';
    return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : undefined;
  }

  /** The time of a notification, in UTC when it names no zone; `undefined` for another form. */
  private _timeOf(value: string | undefined): string | undefined {
    const [, day, time, zone = 'Z'] = ISO_TIME.exec(value ?? '') ?? [];
    if (day === undefined || time === undefined) {
      return undefined;
    }
    const at = new Date(`${day}T${time}${zone.replace(' ', '+')}`);
    return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
  }
}
