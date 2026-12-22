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
  type WireSms,
  type SmsReport,
  type WireReport,
  type SmsTransport,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { alibabaCloudSigner } from '@leyyo/http-signers';
import {
  SMS_ALIBABA_BASE_URL,
  SmsAlibabaConfig,
  type SmsAlibabaOptions,
} from './config/alibaba.config.ts';

/**
 * The native clients, one per action: the ACS3 signature names the action and its version in
 * headers, so every action has a client signed for it.
 */
export interface SmsAlibabaNative {
  /** `SendSms` (2017-05-25): templates. */
  readonly sendSms: HttpClient;
  /**
   * `SendMessageWithTemplate` (2018-05-01): templates to the Chinese mainland, when `templateApi`
   * chooses it.
   */
  readonly withTemplate: HttpClient;
  /** `SendMessageToGlobe` (2018-05-01): texts. */
  readonly globe: HttpClient;
}

/** The setup of `SmsAlibaba`: `.configure(...)`, `.attach()`. */
export class SmsAlibabaSetup extends SmsSetup<SmsAlibaba, SmsAlibabaOptions> {}

/**
 * The answer of `SendSms` (`Code`, `BizId`), of `SendMessageToGlobe` and
 * `SendMessageWithTemplate` (`ResponseCode`, `MessageId`, `Segments`), and the body of the
 * gateway's errors (`Code`).
 */
interface AlibabaAnswer {
  readonly Code?: unknown;
  readonly BizId?: unknown;
  readonly ResponseCode?: unknown;
  readonly MessageId?: unknown;
  readonly Segments?: unknown;
}

/** The API version of `SendSms`. */
const SEND_SMS_VERSION = '2017-05-25';

/** The API version of `SendMessageToGlobe` and `SendMessageWithTemplate`. */
const GLOBE_VERSION = '2018-05-01';

/** The most numbers of `PhoneNumbers` of one `SendSms`. */
const MAX_TO = 1000;

/**
 * The country code of the Chinese mainland, which `SendMessageToGlobe` does not send to and
 * `SendMessageWithTemplate` only sends to.
 */
const MAINLAND = '+86';

/**
 * Alibaba Cloud's codes, without their `isv.` / `isp.` start (`SendSms` writes `isv.X`,
 * `SendMessageToGlobe` the same `X` alone), and the gateway's codes by their start: they say more
 * than the status.
 */
const CODES: readonly (readonly [string, SmsErrorClass])[] = [
  // The gateway: the key, the signature of the request, the rights of the RAM user.
  ['InvalidAccessKeyId', SmsAuthenticationError],
  ['Specified AccessKeyId is not found', SmsAuthenticationError],
  ['SignatureDoesNotMatch', SmsAuthenticationError],
  ['IncompleteSignature', SmsAuthenticationError],
  ['InvalidSecurityToken', SmsAuthenticationError],
  ['Forbidden', SmsAuthenticationError],
  ['NoPermission', SmsAuthenticationError],
  ['RAM_PERMISSION_DENY', SmsAuthenticationError],
  ['FORBIDDEN_ACTION', SmsAuthenticationError],
  ['DENY_IP_RANGE', SmsAuthenticationError],
  // The account and the service.
  ['PRODUCT_UN_SUBSCRIPT', SmsAuthenticationError],
  ['PRODUCT_UNSUBSCRIBE', SmsAuthenticationError],
  ['PRODUCT_NOT_SUBSCRIBED', SmsAuthenticationError],
  ['ACCOUNT_NOT_EXISTS', SmsAuthenticationError],
  ['ACCOUNT_ABNORMAL', SmsAuthenticationError],
  ['ACCOUNT_ILLEGAL', SmsAuthenticationError],
  ['SECURITY_FROZEN_ACCOUNT', SmsAuthenticationError],
  // The sender: a signature or a sender id that is not approved.
  ['SMS_SIGNATURE_ILLEGAL', SmsAuthenticationError],
  ['SMS_SIGN_ILLEGAL', SmsAuthenticationError],
  ['SIGN_STATE_ILLEGAL', SmsAuthenticationError],
  ['INVALID_SENDERID', SmsAuthenticationError],
  ['REJECTED_SENDERID_NOT_AVAILABLE', SmsAuthenticationError],
  ['SENDERID_BLACKLISTED', SmsAuthenticationError],
  ['IMDA_COMPANY_REQUIRE_LOA', SmsAuthenticationError],
  // A limit, a quota or the balance.
  ['Throttling', SmsQuotaError],
  ['QuotaExceeded', SmsQuotaError],
  ['BUSINESS_LIMIT_CONTROL', SmsQuotaError],
  ['DAY_LIMIT_CONTROL', SmsQuotaError],
  ['MONTH_LIMIT_CONTROL', SmsQuotaError],
  ['QPS_LIMIT_CONTROL', SmsQuotaError],
  ['SYSTEM_LIMIT_CONTROL', SmsQuotaError],
  ['FREQUENCY_LIMIT_DAY', SmsQuotaError],
  ['ALERT_LIMIT_DAY', SmsQuotaError],
  ['ALERT_LIMIT_MONTH', SmsQuotaError],
  ['COUNTRY_TRAFFIC_LIMIT', SmsQuotaError],
  ['AMOUNT_NOT_ENOUGH', SmsQuotaError],
  ['OUT_OF_SERVICE', SmsQuotaError],
  // The number.
  ['MOBILE_NUMBER_ILLEGAL', SmsInvalidNumberError],
  ['NOT_SUPPORTED_COUNTRY', SmsInvalidNumberError],
  // The message: blocked numbers and words, a template that does not match.
  ['BLACK_KEY_CONTROL_LIMIT', SmsRejectedError],
  ['CUSTOMER_REFUSED', SmsRejectedError],
  ['SMS_CONTENT_ILLEGAL', SmsRejectedError],
  ['SMS_SECURITY_INTERCEPTED', SmsRejectedError],
  ['SMS_TEMPLATE_ILLEGAL', SmsRejectedError],
  ['TEMPLATE_MISSING_PARAMETERS', SmsRejectedError],
  ['CONTENT_MISSING_PARAMETERS', SmsRejectedError],
  ['LENGTH_LIMIT', SmsRejectedError],
  // The platform.
  ['ServiceUnavailable', SmsUnavailableError],
  ['GATEWAY_ERROR', SmsUnavailableError],
  ['SYSTEM_ERROR', SmsProviderError],
  ['InternalError', SmsProviderError],
];

/** The start of the codes of a mistake of the caller (`isv.`) and of the platform (`isp.`). */
const ISV = 'isv.';
const ISP = 'isp.';

/**
 * Alibaba Cloud SMS over its RPC API, through `HttpClient` of `@leyyo/http`, without the SDK: the
 * parameters in a form body, every request signed with ACS3-HMAC-SHA256 (the signature V3 of
 * Alibaba Cloud OpenAPI) in the `Authorization` header by `alibabaCloudSigner` of
 * `@leyyo/http-signers`.
 * `SmsAlibaba.configure(SMS_ALIBABA_CONFIG)` reads `SMS_ALIBABA_*`,
 * `.configure({ accessKeyId, accessKeySecret, signName })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * A message with a `template` goes as one `SendSms` (2017-05-25) to all its recipients (at most
 * 1,000), with the connection's `signName`; with `templateApi: 'send-message-with-template'` it
 * goes as `SendMessageWithTemplate` (2018-05-01) instead, one recipient per call, only to the
 * Chinese mainland. A message with a `text` goes as `SendMessageToGlobe` (2018-05-01), one
 * recipient per call, never to the Chinese mainland. Opening makes no call.
 */
export class SmsAlibaba extends SmsBase<SmsAlibabaNative, SmsAlibabaOptions> {
  /** The setup of an Alibaba Cloud SMS connection; `main` without a name. */
  static create(name?: string): SmsAlibabaSetup {
    return new SmsAlibabaSetup(
      name,
      (settings, n, _library, hooks) => new SmsAlibaba(n, settings, hooks),
      SmsAlibabaConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsAlibabaOptions, SmsAlibabaOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('alibaba', name, settings, undefined, hooks);
  }
  /**
   * The delivery receipts of an HTTP batch push (`SmsReport`, a JSON array), checked by the secret
   * of its address (`reportSecret`, the query parameter `secret`), since Alibaba signs no push. The
   * `messageId` is `biz_id` (the `BizId` of a send). Its times have no documented time zone, so
   * they are left out.
   * @see https://help.aliyun.com/zh/sms/developer-reference/smsreport-http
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
      throw this.refuseReport('a body that is no list of receipts');
    }
    return items.flatMap((r: unknown): SmsReport[] => {
      const item = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      const bizId = item['biz_id'];
      if (typeof bizId !== 'string' || bizId === '') {
        return [];
      }
      const phone = item['phone_number'];
      const code = typeof item['err_code'] === 'string' ? item['err_code'] : '';
      const isOk = item['success'] === true;
      return [
        {
          messageId: bizId,
          ...(typeof phone === 'string' && /^\d+$/.test(phone)
            ? { to: phone.length === 11 && phone.startsWith('1') ? `+86${phone}` : `+${phone}` }
            : {}),
          status: isOk ? 'delivered' : 'failed',
          providerStatus: code,
          ...(isOk || code === '' ? {} : { reason: code }),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsAlibabaOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /** Creates the clients; makes no call (a key allowed only to send may read nothing else). */
  protected open(): Promise<SmsAlibabaNative> {
    return Promise.resolve({
      sendSms: this._clientOf('SendSms', SEND_SMS_VERSION),
      withTemplate: this._clientOf('SendMessageWithTemplate', GLOBE_VERSION),
      globe: this._clientOf('SendMessageToGlobe', GLOBE_VERSION),
    });
  }

  protected disconnect(): Promise<void> {
    // The clients hold no connection of their own.
    return Promise.resolve();
  }

  protected deliver(
    native: SmsAlibabaNative,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    if (wire.template === undefined) {
      this._checkText(wire);
      return this.deliverEach(wire, signal, async (to, each) =>
        this._resultOf(to, await this._call(native.globe, this._globeOf(wire, to), each)),
      );
    }
    if (this.resolved().templateApi === 'send-message-with-template') {
      this._checkWithTemplate(wire);
      return this.deliverEach(wire, signal, async (to, each) =>
        this._resultOf(
          to,
          await this._call(native.withTemplate, this._withTemplateOf(wire, to), each),
        ),
      );
    }
    this._checkTemplate(wire);
    return this._sendSms(native.sendSms, wire, signal);
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    const answer = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const code =
      typeof answer === 'object' && answer !== null && 'Code' in answer ? answer.Code : undefined;
    return typeof code === 'string' ? code : undefined;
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
    const answer = e.sensitive['body'];
    const code =
      typeof answer === 'object' && answer !== null && 'Code' in answer ? answer.Code : undefined;
    const byCode = typeof code === 'string' ? this._classOfCode(code) : undefined;
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * The class of a code of Alibaba Cloud: the table, then the start (`isv.` a mistake of the
   * caller, `isp.` one of the platform); `undefined` for an unknown code without one.
   */
  private _classOfCode(code: string): SmsErrorClass | undefined {
    const bare = code.startsWith(ISV) || code.startsWith(ISP) ? code.slice(ISV.length) : code;
    const known = CODES.find(([start]) => bare.startsWith(start));
    if (known !== undefined) {
      return known[1];
    }
    if (code.startsWith(ISV)) {
      return SmsRejectedError;
    }
    return code.startsWith(ISP) ? SmsProviderError : undefined;
  }

  /**
   * The error of an answer of 200 whose code is not `OK`.
   * @param code the `Code` or `ResponseCode` of the answer.
   */
  private _errorOf(code: string): BaseError {
    const cls = this._classOfCode(code) ?? SmsProviderError;
    return new cls({ connection: this.name, driver: this.tech, op: 'send', reason: code });
  }

  /**
   * What `SendMessageToGlobe` cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _checkText(wire: WireSms): void {
    if (wire.to.some((to) => to.startsWith(MAINLAND))) {
      // Texts reach the Chinese mainland only through an approved template.
      this._refuse('to');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
  }

  /**
   * What `SendSms` cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _checkTemplate(wire: WireSms): void {
    if (this.resolved().signName === undefined) {
      // The signature is the sender of a template message.
      this._refuse('from');
    }
    if (wire.to.length > MAX_TO) {
      this._refuse('to');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
  }

  /**
   * What `SendMessageWithTemplate` cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _checkWithTemplate(wire: WireSms): void {
    if (this.resolved().signName === undefined) {
      // `From` is the signature of the message, and required.
      this._refuse('from');
    }
    if (wire.to.some((to) => !to.startsWith(MAINLAND))) {
      // The operation sends to the Chinese mainland only.
      this._refuse('to');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // `ValidityPeriod` has no documented unit.
      this._refuse('validity');
    }
  }

  /** @throws {SmsInvalidError} with the `field`. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * Sends a template to every recipient in one `SendSms`; `BizId` is the id of the sending.
   * @throws {BaseError} the class of the `Code` of the answer when it is not `OK`;
   * {SmsProviderError} without a `BizId`.
   */
  private async _sendSms(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const { signName, smsUpExtendCode } = this.resolved();
    const data = wire.template?.data;
    const params: Record<string, string | undefined> = {
      // `[country code][number]`, without the `+`; Chinese mainland numbers keep their 86.
      PhoneNumbers: wire.to.map((to) => to.slice(1)).join(','),
      SignName: signName,
      TemplateCode: wire.template?.id,
      TemplateParam: data === undefined ? undefined : JSON.stringify(data),
      SmsUpExtendCode: smsUpExtendCode,
      OutId: wire.reference,
    };
    const body = await this._call(native, params, signal);
    const id = body?.BizId;
    if (typeof id !== 'string' || id === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return { batchId: id, results: wire.to.map((to) => ({ to, isAccepted: true })) };
  }

  /** The parameters of `SendMessageWithTemplate` for one recipient. */
  private _withTemplateOf(wire: WireSms, to: string): Record<string, string | undefined> {
    const { signName, smsUpExtendCode } = this.resolved();
    const data = wire.template?.data;
    return {
      // `[country code][number]`, without the `+`.
      To: to.slice(1),
      // The signature of the message.
      From: signName,
      TemplateCode: wire.template?.id,
      TemplateParam: data === undefined ? undefined : JSON.stringify(data),
      SmsUpExtendCode: smsUpExtendCode,
    };
  }

  /** The parameters of `SendMessageToGlobe` for one recipient. */
  private _globeOf(wire: WireSms, to: string): Record<string, string | undefined> {
    const from = wire.from?.value;
    return {
      To: to.slice(1),
      // A sender id, or a number without its `+`.
      From: from?.startsWith('+') === true ? from.slice(1) : from,
      Message: wire.text,
      Type: this.resolved().messageType,
      TaskId: wire.reference,
      ValidityPeriod:
        wire.validityMs === undefined ? undefined : String(Math.ceil(wire.validityMs / 1000)),
    };
  }

  /**
   * Signs and posts the parameters (those without a value left out) and answers the body.
   * @throws {BaseError} the class of the `Code` or `ResponseCode` of an answer of 200 that is not
   * `OK`.
   */
  private async _call(
    native: HttpClient,
    params: Readonly<Record<string, string | undefined>>,
    signal: AbortSignal,
  ): Promise<AlibabaAnswer | undefined> {
    const given = Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined);
    const { body } = await native.post<AlibabaAnswer | undefined>(
      '/',
      new URLSearchParams(given).toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal,
        retry: false,
      },
    );
    // SendSms answers its status in Code, the operations of 2018-05-01 in ResponseCode.
    const code = body?.Code ?? body?.ResponseCode;
    if (typeof code === 'string' && code !== 'OK') {
      throw this._errorOf(code);
    }
    return body;
  }

  /**
   * The result of one recipient of `SendMessageToGlobe` or `SendMessageWithTemplate`: its
   * `MessageId` and `Segments` (a string).
   * @throws {SmsProviderError} for an answer without a `MessageId`.
   */
  private _resultOf(to: string, body: AlibabaAnswer | undefined): SmsRecipientResult {
    const id = body?.MessageId;
    if (typeof id !== 'string' || id === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const segments = Number(body?.Segments);
    return {
      to,
      isAccepted: true,
      messageId: id,
      ...(Number.isInteger(segments) && segments > 0 ? { segments } : {}),
    };
  }

  /** A client signed for `action` of `version`. */
  private _clientOf(action: string, version: string): HttpClient {
    const { accessKeyId, accessKeySecret, baseUrl, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return new HttpClient({
      ...this.insecureOption(),
      name: 'alibaba',
      baseUrl: (baseUrl ?? SMS_ALIBABA_BASE_URL).replace(/\/+$/, ''),
      // A third party: no correlation id, no baggage.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      signer: alibabaCloudSigner({ accessKeyId, accessKeySecret, action, version }),
      // 0 leaves the time to the client's provider.
      ...(timeoutMs === 0 ? {} : { timeoutMs }),
    });
  }
}
