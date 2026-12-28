import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import { randomUUID } from 'node:crypto';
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
  SMS_FIRETEXT_BASE_URL,
  SmsFiretextConfig,
  type SmsFiretextOptions,
} from './config/firetext.config.ts';

/** The setup of `SmsFiretext`: `.configure(...)`, `.attach()`. */
export class SmsFiretextSetup extends SmsSetup<SmsFiretext, SmsFiretextOptions> {}

/** The longest text: 612 characters, 4 parts of GSM; an extension character (`€`) counts twice. */
export const SMS_FIRETEXT_MAX_TEXT = 612;

/** A sender FireText takes: 3 to 11 letters and digits. */
const SENDER = /^[A-Za-z0-9]{3,11}$/;

/** An answer: `<status no>:<no of credits used> <description>` (`0:1 SMS successfully queued`). */
const ANSWER = /^\s*(\d+)\s*:/;

/** The classes of the statuses of `sendsms` other than `0` (queued). */
const SEND_CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '1': SmsAuthenticationError, // authentication error
  '2': SmsInvalidNumberError, // destination number(s) error
  '3': SmsRejectedError, // from error
  '4': SmsRejectedError, // group not recognised
  '5': SmsRejectedError, // message error
  '6': SmsRejectedError, // send time error
  '7': SmsQuotaError, // insufficient credit
  '8': SmsRejectedError, // invalid delivery receipt URL
  '9': SmsAuthenticationError, // sub-account error (not recognised)
  '10': SmsRejectedError, // repeat expiry/interval error
  '11': SmsRejectedError, // repeat expiry error
  '12': SmsRejectedError, // message loop detected
};

/** The statuses of a delivery receipt. */
const FIRETEXT_STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  '0': 'delivered',
  '1': 'rejected', // declined
  '2': 'sent', // undelivered, still pending with the network
};

/** The statuses of a receipt that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['sent', 'delivered'];

/** Decodes an answer that came as bytes (a content type that is no text). */
const DECODER = new TextDecoder();

/**
 * FireText (United Kingdom) over its SMS API (`POST /api/sendsms`, a form), through `HttpClient`
 * of `@leyyo/http`, without an SDK: the API key in the form body, never in the address.
 * `SmsFiretext.configure(SMS_FIRETEXT_CONFIG)` reads `SMS_FIRETEXT_*`,
 * `.configure({ apiKey, from })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * FireText answers one status for a whole request, so a message goes as one call per recipient
 * (`deliverEach`). Its receipts carry only the `reference` of a message, so the driver gives every
 * message one of its own, its `messageId`. Send times and validities are refused, the caller's
 * reference and tags dropped; a sender is required. Opening makes no call; `ping` reads the credit.
 */
export class SmsFiretext extends SmsBase<HttpClient, SmsFiretextOptions> {
  /** The setup of a FireText connection; `main` without a name. */
  static create(name?: string): SmsFiretextSetup {
    return new SmsFiretextSetup(
      name,
      (settings, n, _library, hooks) => new SmsFiretext(n, settings, hooks),
      SmsFiretextConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsFiretextOptions, SmsFiretextOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('firetext', name, settings, undefined, hooks);
  }

  /**
   * A delivery receipt (a form with `mobile`, `status`, `reference` and `time`), checked by the
   * secret of its address (`reportSecret`, the query parameter `secret`), since FireText signs no
   * receipt. The `messageId` is `reference`; one without a reference gives no report. `time` has no
   * documented time zone, so it is left out.
   * @see https://www.firetext.co.uk/docs#reports-receive
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const form = this.reportFormOf(wire);
    const messageId = form['reference']?.trim() ?? '';
    if (messageId === '') {
      return [];
    }
    const to = this._e164Of(form['mobile'] ?? '');
    const providerStatus = form['status']?.trim() ?? '';
    const status = FIRETEXT_STATUSES[providerStatus] ?? 'unknown';
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to }),
        status,
        providerStatus,
        ...(ON_THE_WAY.includes(status) || providerStatus === '' ? {} : { reason: providerStatus }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsFiretextOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.firetext.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.firetext.missing-credentials',
        'A FireText connection needs an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'FireText takes the API key of the account with every call; it is made under "Settings > API" of the account.',
          fix: 'Give SMS_FIRETEXT_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'firetext',
        baseUrl: baseUrl ?? SMS_FIRETEXT_BASE_URL,
        // A third party: no correlation id, no baggage; the API key goes in the form body.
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

  /** Reads the credit of the account (`/credit`), which proves the API key; it sends nothing. */
  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    const code = this._codeOf(await this._post(native, 'credit', {}, signal));
    if (code !== '0') {
      // 1 is the credentials, 2 the sub-account.
      const cls = code === '1' || code === '2' ? SmsAuthenticationError : SmsProviderError;
      throw this._failureOf(cls, code, 'ping');
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const from = this._check(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      // The receipts carry no id of FireText, only this reference.
      const reference = randomUUID().replace(/-/g, '');
      const fields = this._fieldsOf(wire, from, to, reference);
      const code = this._codeOf(await this._post(native, 'sendsms', fields, each));
      if (code !== '0') {
        const cls = (code === undefined ? undefined : SEND_CODES[code]) ?? SmsProviderError;
        throw this._failureOf(cls, code, 'send');
      }
      return { to, isAccepted: true, messageId: reference };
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
    const byCode = SEND_CODES[this._codeOf(e.sensitive['body']) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** FireText's status of an error, `firetext-<status>`, the `reason` a caller sees. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined || SEND_CODES[code] === undefined ? undefined : `firetext-${code}`;
  }

  /** Posts a form with the API key and the sub-account; answers the body. */
  private async _post(
    native: HttpClient,
    path: string,
    fields: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<unknown> {
    const { apiKey, subaccount } = this.resolved();
    const form = new URLSearchParams({
      apiKey,
      ...fields,
      ...(subaccount === undefined ? {} : { subaccount }),
    });
    const { body } = await native.post(path, form.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: '*/*' },
      signal,
      retry: false,
    });
    return body;
  }

  /** The status an answer starts with, as text; `undefined` for a body that is no answer. */
  private _codeOf(body: unknown): string | undefined {
    const text = body instanceof Uint8Array ? DECODER.decode(body) : body;
    const code = typeof text === 'string' ? ANSWER.exec(text)?.[1] : undefined;
    return code === undefined ? undefined : String(Number(code));
  }

  /** The error of an answer other than `0`, its status the reason. */
  private _failureOf(cls: SmsErrorClass, code: string | undefined, op: string): BaseError {
    return new cls({
      connection: this.name,
      driver: this.tech,
      op,
      ...(code === undefined ? {} : { reason: `firetext-${code}` }),
    });
  }

  /**
   * What the API cannot take, refused before the call; answers the sender.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): string {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (Object.keys(wire.template?.data ?? {}).length > 0) {
      // `template` names a stored text; the API documents no values for it.
      refuse('template');
    }
    if ((wire.counted?.units ?? 0) > SMS_FIRETEXT_MAX_TEXT) {
      refuse('text');
    }
    if (wire.sendAt !== undefined) {
      // `schedule` has no time zone, and FireText documents none: it could go an hour off.
      refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // `expires` ends a repeated message; a single one has no validity.
      refuse('validity');
    }
    const sender = wire.from === undefined ? '' : this._senderOf(wire.from);
    return SENDER.test(sender) ? sender : refuse('from');
  }

  /** The sender as `from` takes it: a UK number from its `0` (11 digits), another without `+`. */
  private _senderOf(from: WireSender): string {
    return from.kind === 'phone' ? from.value.replace(/^\+44/, '0').replace('+', '') : from.value;
  }

  /** The fields of one recipient: the number without `+`, the text or the stored template. */
  private _fieldsOf(
    wire: WireSms,
    from: string,
    to: string,
    reference: string,
  ): Record<string, string> {
    const { receiptUrl } = this.resolved();
    return {
      to: to.slice(1),
      from,
      ...(wire.template === undefined
        ? { message: wire.text ?? '', unicode: wire.counted?.encoding === 'ucs-2' ? '1' : '0' }
        : // The text is FireText's, so it finds the encoding itself.
          { template: wire.template.id, unicode: '2' }),
      reference,
      ...(receiptUrl === undefined ? {} : { receipt: receiptUrl }),
    };
  }

  /** A number of a receipt in E.164: a UK number may start with `0`; `undefined` for none. */
  private _e164Of(mobile: string): string | undefined {
    const digits = mobile.replace(/\D/g, '');
    if (digits === '') {
      return undefined;
    }
    if (digits.startsWith('00')) {
      return `+${digits.slice(2)}`;
    }
    return digits.startsWith('0') ? `+44${digits.slice(1)}` : `+${digits}`;
  }
}
