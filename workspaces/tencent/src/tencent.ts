import { BaseError, type HookSet } from '@leyyo/core';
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
  type SmsSettings,
  type SmsTemplate,
  type WireSms,
  type SmsReport,
  type SmsReportStatus,
  type WireReport,
  type SmsTransport,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { tencentCloudSigner } from '@leyyo/http-signers';
import {
  SMS_TENCENT_ENDPOINT,
  SmsTencentConfig,
  type SmsTencentOptions,
} from './config/tencent.config.ts';

/** The setup of `SmsTencent`: `.configure(...)`, `.attach()`. */
export class SmsTencentSetup extends SmsSetup<SmsTencent, SmsTencentOptions> {}

/** The status of one number in the answer of `SendSms`. */
interface SendStatus {
  readonly SerialNo?: unknown;
  readonly PhoneNumber?: unknown;
  readonly Fee?: unknown;
  readonly Code?: unknown;
}

/** The answer of `SendSms`: the statuses, or the error of the whole call. */
interface SendSmsAnswer {
  readonly SendStatusSet?: unknown;
  readonly Error?: { readonly Code?: unknown };
}

/** The body of every answer of Tencent Cloud API 3.0. */
interface TencentBody {
  readonly Response?: SendSmsAnswer;
}

/** The service of the credential scope of TC3. */
const SERVICE = 'sms';

/** The action of the request. */
const ACTION = 'SendSms';

/** The API version of `SendSms`. */
const VERSION = '2021-01-11';

/** The most numbers of `PhoneNumberSet`. */
const MAX_TO = 200;

/** The most bytes of `SessionContext` (less than 512). */
const MAX_SESSION_BYTES = 511;

/** The country code of the Chinese mainland: a request has only such numbers or none. */
const MAINLAND = '+86';

/** The `Code` of a number Tencent took. */
const OK = 'Ok';

/** Tencent's error codes (`Error.Code`, or `Code` of a number), exactly; they say more than their family. */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  // The setup: the signature, the application, the region.
  'FailedOperation.SignatureIncorrectOrUnapproved': SmsAuthenticationError,
  'InvalidParameterValue.SdkAppIdNotExist': SmsAuthenticationError,
  'UnsupportedOperation.UnsupportedRegion': SmsAuthenticationError,
  // The balance.
  'FailedOperation.InsufficientBalanceInSmsPackage': SmsQuotaError,
  // The number, or a country the application may not send to.
  'InvalidParameterValue.IncorrectPhoneNumber': SmsInvalidNumberError,
  'LimitExceeded.AppCountryOrRegionInBlacklist': SmsInvalidNumberError,
  // The platform.
  'InternalError.Timeout': SmsTimeoutError,
  'InternalError.SendAndRecvFail': SmsUnavailableError,
};

/** Tencent's error families (the code before the first `.`), after the exact codes. */
const FAMILIES: Readonly<Record<string, SmsErrorClass>> = {
  AuthFailure: SmsAuthenticationError,
  UnauthorizedOperation: SmsAuthenticationError,
  OperationDenied: SmsAuthenticationError,
  RequestLimitExceeded: SmsQuotaError,
  LimitExceeded: SmsQuotaError,
  FailedOperation: SmsRejectedError,
  InvalidParameter: SmsRejectedError,
  InvalidParameterValue: SmsRejectedError,
  MissingParameter: SmsRejectedError,
  UnknownParameter: SmsRejectedError,
  UnsupportedOperation: SmsRejectedError,
  ResourceUnavailable: SmsUnavailableError,
  ResourceInsufficient: SmsUnavailableError,
  InternalError: SmsProviderError,
};

/** `report_status` of a status callback. */
const REPORT_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  SUCCESS: 'delivered',
  FAIL: 'failed',
};

/** A variable of a Tencent template: `{1}`, `{2}`, ... */
const VARIABLE = /^[1-9]\d*$/;

/**
 * Tencent Cloud SMS over `SendSms` of its API 3.0 (2021-01-11), through `HttpClient` of
 * `@leyyo/http`, without the SDK: every request is signed with TC3-HMAC-SHA256 in the
 * `Authorization` header by `tencentCloudSigner` of `@leyyo/http-signers`. The application attaches
 * an http-client provider (`@leyyo/http-fetch`).
 * `SmsTencent.configure(SMS_TENCENT_CONFIG)` reads `SMS_TENCENT_*`,
 * `.configure({ secretId, secretKey, region, smsSdkAppId, signName })` takes the options.
 *
 * Tencent sends approved templates only: a message with a `text` is refused, a `template` goes to
 * all its recipients (at most 200, all of the Chinese mainland or none) in one call, with its
 * variables `{1}`, `{2}`, ... from `data` keys `"1"`, `"2"`, .... Tencent answers a status per
 * number; a number it refused is a refused result. Opening makes no call.
 */
export class SmsTencent extends SmsBase<HttpClient, SmsTencentOptions> {
  /** The setup of a Tencent Cloud SMS connection; `main` without a name. */
  static create(name?: string): SmsTencentSetup {
    return new SmsTencentSetup(
      name,
      (settings, n, _library, hooks) => new SmsTencent(n, settings, hooks),
      SmsTencentConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsTencentOptions, SmsTencentOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('tencent', name, settings, undefined, hooks);
  }

  /**
   * The statuses of a status callback (a JSON array, up to 100 entries of one or several sends):
   * checked by the secret of its address (`reportSecret`, the query parameter `secret`), since
   * Tencent documents no signature of the callback. The `messageId` is `sid` (the `SerialNo` of a
   * send). `user_receive_time` has no documented time zone, so it is left out.
   * @see https://www.tencentcloud.com/document/api/382/43547
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    let items: unknown;
    try {
      items = JSON.parse(wire.body);
    } catch {
      throw this.refuseReport('a body that is no JSON');
    }
    if (!Array.isArray(items)) {
      throw this.refuseReport('a body that is no list of statuses');
    }
    return items.flatMap((r: unknown): SmsReport[] => {
      const item = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      const sid = item['sid'];
      if (typeof sid !== 'string' || sid === '') {
        return [];
      }
      const nation = item['nationcode'];
      const mobile = item['mobile'];
      const providerStatus = typeof item['report_status'] === 'string' ? item['report_status'] : '';
      const status = REPORT_STATUSES[providerStatus] ?? 'unknown';
      const code = item['errmsg'];
      return [
        {
          messageId: sid,
          ...(typeof nation === 'string' &&
          typeof mobile === 'string' &&
          /^\d+$/.test(nation) &&
          /^\d+$/.test(mobile)
            ? { to: `+${nation}${mobile}` }
            : {}),
          status,
          providerStatus,
          ...(status !== 'delivered' && typeof code === 'string' && code !== ''
            ? { reason: code }
            : {}),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsTencentOptions): readonly SmsTransport[] {
    return options.endpoint === undefined ? [] : [{ address: options.endpoint }];
  }

  /** Creates the signed client; makes no call (a key allowed only to send may read nothing else). */
  protected open(): Promise<HttpClient> {
    const { secretId, secretKey, region, endpoint, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'tencent',
        baseUrl: endpoint ?? SMS_TENCENT_ENDPOINT,
        // A third party: no correlation id, no baggage.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: tencentCloudSigner({
          secretId,
          secretKey,
          service: SERVICE,
          action: ACTION,
          version: VERSION,
          region,
        }),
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
    const request = this._requestOf(wire);
    const { body } = await native.post<TencentBody | undefined>('/', request, {
      signal,
      retry: false,
    });
    const answer = body?.Response ?? {};
    const code = answer.Error?.Code;
    if (typeof code === 'string' && code !== '') {
      // Tencent answers 200 with the error of the whole call.
      const cls = this._classOfCode(code);
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason: code });
    }
    return { results: this._resultsOf(wire, answer) };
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
    // An error status: Tencent's code when the body has one, else the status.
    const code = this._codeOfBody(e.sensitive['body']);
    if (code !== undefined) {
      return this._classOfCode(code);
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** `Response.Error.Code` of the body of an error answer; `undefined` without one. */
  private _codeOfBody(body: unknown): string | undefined {
    const response =
      typeof body === 'object' && body !== null && 'Response' in body ? body.Response : undefined;
    const error =
      typeof response === 'object' && response !== null && 'Error' in response
        ? response.Error
        : undefined;
    const code =
      typeof error === 'object' && error !== null && 'Code' in error ? error.Code : undefined;
    return typeof code === 'string' && code !== '' ? code : undefined;
  }

  /** The class of an error code: Tencent's codes, then their families. */
  private _classOfCode(code: string): SmsErrorClass {
    return CODES[code] ?? FAMILIES[code.split('.')[0] ?? ''] ?? SmsProviderError;
  }

  /** @throws {SmsInvalidError} with the `field`. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * What `SendSms` cannot take, refused before the call; answers the sender id of the message, for
   * recipients outside the Chinese mainland.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): WireSms['from'] {
    const mainland = wire.to.filter((to) => to.startsWith(MAINLAND)).length;
    if (wire.to.length > MAX_TO || (mainland > 0 && mainland < wire.to.length)) {
      this._refuse('to');
    }
    // A sender id goes to other countries only; a number or a short code is no sender id.
    const senderId = mainland === 0 ? wire.from : undefined;
    if (senderId !== undefined && senderId.kind !== 'alphanumeric') {
      this._refuse('from');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    if (wire.reference !== undefined && Buffer.byteLength(wire.reference) > MAX_SESSION_BYTES) {
      this._refuse('reference');
    }
    return senderId;
  }

  /**
   * The request of `SendSms` of a message.
   * @throws {SmsInvalidError} for what `SendSms` cannot take.
   */
  private _requestOf(wire: WireSms): Record<string, unknown> {
    const { smsSdkAppId, signName, extendCode } = this.resolved();
    const { template, reference } = wire;
    if (template === undefined) {
      // Tencent sends approved templates only.
      this._refuse('text');
    }
    const senderId = this._check(wire);
    const params = this._paramsOf(template);
    return {
      PhoneNumberSet: wire.to,
      SmsSdkAppId: smsSdkAppId,
      TemplateId: template.id,
      ...(signName === undefined ? {} : { SignName: signName }),
      ...(params.length === 0 ? {} : { TemplateParamSet: params }),
      ...(extendCode === undefined ? {} : { ExtendCode: extendCode }),
      ...(reference === undefined ? {} : { SessionContext: reference }),
      ...(senderId === undefined ? {} : { SenderId: senderId.value }),
    };
  }

  /**
   * `TemplateParamSet` of a template: the values of its variables `{1}`, `{2}`, ... in their order,
   * from the keys `"1"`, `"2"`, ... of its `data`.
   * @throws {SmsInvalidError} for a key that is no number, or numbers with a gap.
   */
  private _paramsOf(template: SmsTemplate): string[] {
    const entries = Object.entries(template.data ?? {});
    if (entries.some(([key]) => !VARIABLE.test(key))) {
      this._refuse('template');
    }
    const sorted = entries.sort(([a], [b]) => Number(a) - Number(b));
    if (sorted.some(([key], index) => Number(key) !== index + 1)) {
      this._refuse('template');
    }
    return sorted.map(([, value]) => value);
  }

  /**
   * The result of every recipient from `SendStatusSet`: `Ok` took it (`SerialNo` its id, `Fee`
   * its parts), another `Code` refused it.
   * @throws {SmsProviderError} without a status for a recipient; the class of the first `Code`
   * when Tencent refused every recipient.
   */
  private _resultsOf(wire: WireSms, answer: SendSmsAnswer): SmsRecipientResult[] {
    const statuses = Array.isArray(answer.SendStatusSet)
      ? (answer.SendStatusSet as readonly SendStatus[])
      : [];
    const results = wire.to.map((to, index) => {
      // By its number; by its place only when the answer has a status for every number.
      const status =
        statuses.find((s) => s.PhoneNumber === to) ??
        (statuses.length === wire.to.length ? statuses[index] : undefined);
      if (status === undefined) {
        throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
      }
      return this._resultOf(to, status);
    });
    const [first] = results;
    if (first?.reason !== undefined && results.every((r) => !r.isAccepted)) {
      // Every number refused for the same setup or limit: the error of its code.
      const cls = this._classOfCode(first.reason);
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason: first.reason });
    }
    return results;
  }

  /** The result of one recipient from its status. */
  private _resultOf(to: string, status: SendStatus): SmsRecipientResult {
    const code = typeof status.Code === 'string' ? status.Code : 'unknown';
    if (code !== OK) {
      return { to, isAccepted: false, reason: code };
    }
    const fee = status.Fee;
    return {
      to,
      isAccepted: true,
      ...(typeof status.SerialNo === 'string' ? { messageId: status.SerialNo } : {}),
      ...(typeof fee === 'number' && Number.isInteger(fee) && fee > 0 ? { segments: fee } : {}),
    };
  }
}
