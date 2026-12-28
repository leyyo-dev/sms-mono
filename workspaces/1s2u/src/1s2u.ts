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
import { SMS_1S2U_BASE_URL, Sms1s2uConfig, type Sms1s2uOptions } from './config/1s2u.config.ts';

/** The setup of `Sms1s2u`: `.configure(...)`, `.attach()`. */
export class Sms1s2uSetup extends SmsSetup<Sms1s2u, Sms1s2uOptions> {}

/** The most parts of a message: 5, of 153 plain characters or 67 Unicode ones. */
export const SMS_1S2U_MAX_PARTS = 5;

/** The longest Unicode text in one part, and the characters of a part of a longer one. */
const UNICODE_SINGLE = 70;
const UNICODE_PART = 67;

/** A text of ASCII characters only, which `mt=0` (English) takes. */
const ASCII = /^[\n\r\x20-\x7e]*$/;

/** The answer of a message that was taken: `OK: <id>`. */
const TAKEN = /^OK\s*:\s*(\S+)$/i;

/** The answer of one that was not: a code, alone or after `ERROR`. */
const REFUSED = /^(?:ERROR\s*[:,-]?\s*)?(\d{2,4})$/i;

/** 1s2u's error codes; `00`, `000` and `0000` are three of them, so they stay texts. */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '0000': SmsUnavailableError, // the service is down for now
  '000': SmsRejectedError, // a required parameter is missing
  '00': SmsAuthenticationError, // a wrong username or password, or an expired trial
  '0020': SmsQuotaError, // not enough credits
  '0030': SmsRejectedError, // an invalid sender name
  '0041': SmsInvalidNumberError, // an invalid mobile number
  '0042': SmsInvalidNumberError, // a network that is not supported or activated
  '0050': SmsRejectedError, // an invalid text
  '0051': SmsRejectedError, // an invalid message type
  '0060': SmsRejectedError, // an invalid submission limit
};

/** The boundary in the content type of a multipart report, quoted or not. */
const BOUNDARY = /;\s*boundary=(?:"([^"]+)"|([^\s;"]+))/i;

/** The name of a field in the headers of its part. */
const PART_NAME = /^content-disposition:[^\r\n]*;\s*name="?([\w-]+)/im;

/** The statuses of a delivery report (`response`). */
const REPORT_STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  DELIVRD: 'delivered',
  UNDELIV: 'failed',
  EXPIRED: 'expired',
};

/**
 * 1s2u over its SMS API 3.0 (`POST /bulksms`, a form), through `HttpClient` of `@leyyo/http`,
 * without an SDK: the username and password of the account in the form body, never in the address.
 * `Sms1s2u.configure(SMS_1S2U_CONFIG)` reads `SMS_1S2U_*`,
 * `.configure({ username, password, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * 1s2u documents the answer of one number only, so a message goes as one call per recipient
 * (`deliverEach`). A sender is required; templates, send times and validities are refused, a
 * reference and tags dropped. Opening makes no call, and neither does `ping`.
 */
export class Sms1s2u extends SmsBase<HttpClient, Sms1s2uOptions> {
  /** The setup of a 1s2u connection; `main` without a name. */
  static create(name?: string): Sms1s2uSetup {
    return new Sms1s2uSetup(
      name,
      (settings, n, _library, hooks) => new Sms1s2u(n, settings, hooks),
      Sms1s2uConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<Sms1s2uOptions, Sms1s2uOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('1s2u', name, settings, undefined, hooks);
  }

  /**
   * A delivery report (`msisdn`, `source`, `sms_id`, `sent_date`, `response`; a multipart or
   * url-encoded form, or JSON), checked by the secret of its address (`reportSecret`, the query
   * parameter `secret`), since 1s2u signs no report. The `messageId` is `sms_id`; one without it
   * gives no report. `sent_date` has no documented form or time zone, so it is left out.
   * @see https://1s2u.com/sms-developers
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields = this._reportFieldsOf(wire);
    const messageId = this._textOf(fields['sms_id']);
    if (messageId === '') {
      return [];
    }
    const number = this._textOf(fields['msisdn']).replace(/\D/g, '');
    const providerStatus = this._textOf(fields['response']);
    const status = REPORT_STATUSES[providerStatus.toUpperCase()] ?? 'unknown';
    return [
      {
        messageId,
        ...(number === '' ? {} : { to: `+${number}` }),
        status,
        providerStatus,
        ...(status === 'delivered' || providerStatus === '' ? {} : { reason: providerStatus }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: Sms1s2uOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.sms-1s2u.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, password, baseUrl, callTimeoutMs } = this.resolved();
    if (username.trim() === '' || password.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.sms-1s2u.missing-credentials',
        'A 1s2u connection needs the username and the password of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: '1s2u takes the username and the password of the account with every call.',
          fix: 'Give SMS_1S2U_USERNAME and SMS_1S2U_PASSWORD.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: '1s2u',
        baseUrl: baseUrl ?? SMS_1S2U_BASE_URL,
        // A third party: no correlation id, no baggage; the credentials go in the form body.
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

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const fields = this._fieldsOf(wire);
    const segments = this._partsOf(wire);
    return this.deliverEach(wire, signal, async (to, each): Promise<SmsRecipientResult> => {
      const form = new URLSearchParams({ ...fields, mno: to.slice(1) });
      const { body } = await native.post('bulksms', form.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: '*/*' },
        signal: each,
        retry: false,
      });
      const messageId = TAKEN.exec(this._bodyOf(body))?.[1];
      if (messageId === undefined) {
        throw this._failureOf(body);
      }
      return { to, isAccepted: true, messageId, segments };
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
    const byCode = CODES[this._codeOf(e.sensitive['body']) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** 1s2u's error code (`0041`), when it is a known one. */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === undefined || CODES[code] === undefined ? undefined : code;
  }

  /**
   * The fields of every call, what the API cannot take refused before it.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _fieldsOf(wire: WireSms): Record<string, string> {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    const { from, text = '' } = wire;
    if (wire.template !== undefined) {
      refuse('template');
    }
    if (wire.sendAt !== undefined) {
      refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      refuse('validity');
    }
    if (this._partsOf(wire) > SMS_1S2U_MAX_PARTS) {
      refuse('text');
    }
    const { username, password } = this.resolved();
    const isPlain = this._isPlain(wire);
    return {
      username,
      password,
      mt: isPlain ? '0' : '1',
      // A phone number keeps its `+`, so the handset shows it.
      sid: from?.value ?? refuse('from'),
      msg: isPlain ? text : this._hexOf(text),
    };
  }

  /**
   * Whether a text goes as it is (`mt=0`, "English"): only ASCII of the GSM alphabet. 1s2u wants
   * any other language as Unicode, also letters the GSM alphabet has (`é`, `ñ`).
   */
  private _isPlain(wire: WireSms): boolean {
    return wire.counted?.encoding !== 'ucs-2' && ASCII.test(wire.text ?? '');
  }

  /** The parts of a text as 1s2u sends it: a GSM text outside ASCII counts as Unicode. */
  private _partsOf(wire: WireSms): number {
    const { counted, text = '' } = wire;
    if (counted !== undefined && (counted.encoding === 'ucs-2' || this._isPlain(wire))) {
      return counted.segments;
    }
    return text.length <= UNICODE_SINGLE ? 1 : Math.ceil(text.length / UNICODE_PART);
  }

  /** A text in UTF-16 (big endian) as hexadecimal digits, 4 per code unit. */
  private _hexOf(text: string): string {
    return Buffer.from(text, 'utf16le').swap16().toString('hex').toUpperCase();
  }

  /** The error of a `200` that is no `OK: <id>`: the class of its code. */
  private _failureOf(body: unknown): BaseError {
    const code = this._codeOf(body);
    const cls = CODES[code ?? ''] ?? SmsProviderError;
    return new cls({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      ...(code === undefined ? {} : { reason: code }),
    });
  }

  /** The error code of an answer, as text; `undefined` for a body that has none. */
  private _codeOf(body: unknown): string | undefined {
    return REFUSED.exec(this._bodyOf(body))?.[1];
  }

  /** The text of an answer, whatever form it came in. */
  private _bodyOf(body: unknown): string {
    return this._textOf(body instanceof Uint8Array ? new TextDecoder().decode(body) : body);
  }

  /** The fields of a report: a JSON object, a multipart form or a url-encoded one. */
  private _reportFieldsOf(wire: WireReport): Readonly<Record<string, unknown>> {
    if (wire.body.trimStart().startsWith('{')) {
      return this.reportJsonOf(wire);
    }
    const type = wire.headers['content-type'] ?? '';
    if (!/^multipart\/form-data/i.test(type)) {
      return this.reportFormOf(wire);
    }
    const [, quoted, bare] = BOUNDARY.exec(type) ?? [];
    const boundary = quoted ?? bare;
    if (boundary === undefined) {
      throw this.refuseReport('a multipart body without a boundary');
    }
    return this._partFieldsOf(wire.body, boundary);
  }

  /** The text fields of a multipart body, each once (the first value). */
  private _partFieldsOf(body: string, boundary: string): Readonly<Record<string, string>> {
    const fields: Record<string, string> = {};
    for (const part of body.split(`--${boundary}`)) {
      const end = part.indexOf('\r\n\r\n');
      const name = end < 0 ? undefined : PART_NAME.exec(part.slice(0, end))?.[1];
      if (name !== undefined && !Object.hasOwn(fields, name)) {
        fields[name] = part.slice(end + 4);
      }
    }
    return fields;
  }

  /** A text, or a number as text; empty for anything else. */
  private _textOf(value: unknown): string {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' ? text.trim() : '';
  }
}
