import type { HookSet } from '@leyyo/core';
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
} from '@leyyo/sms';
import tencentcloud from 'tencentcloud-sdk-nodejs-sms';
import {
  SMS_TENCENT_ENDPOINT,
  SmsTencentConfig,
  type SmsTencentOptions,
} from './config/tencent.config.ts';

/** The client of the Tencent Cloud SDK for SMS (API version 2021-01-11). */
const SmsClient = tencentcloud.sms.v20210111.Client;

/** The native client: the Tencent Cloud SDK's client of SMS. */
export type SmsTencentNative = InstanceType<typeof SmsClient>;

/** The setup of `SmsTencent`: `.configure(...)`, `.attach()`. */
export class SmsTencentSetup extends SmsSetup<SmsTencent, SmsTencentOptions> {}

/** The status of one number in the answer of `SendSms`. */
interface SendStatus {
  readonly SerialNo?: unknown;
  readonly PhoneNumber?: unknown;
  readonly Fee?: unknown;
  readonly Code?: unknown;
}

/** The answer of `SendSms`. */
interface SendSmsAnswer {
  readonly SendStatusSet?: unknown;
}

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

/** A variable of a Tencent template: `{1}`, `{2}`, ... */
const VARIABLE = /^[1-9]\d*$/;

/**
 * Tencent Cloud SMS over `SendSms` of its API 3.0 (2021-01-11), through the Tencent Cloud SDK
 * (`tencentcloud-sdk-nodejs-sms`): the API is signed with TC3-HMAC-SHA256 in the `Authorization`
 * header, which `HttpClient` of `@leyyo/http` does not let a caller write (`docs/design.md`).
 * `SmsTencent.configure(SMS_TENCENT_CONFIG)` reads `SMS_TENCENT_*`,
 * `.configure({ secretId, secretKey, region, smsSdkAppId, signName })` takes the options.
 *
 * Tencent sends approved templates only: a message with a `text` is refused, a `template` goes to
 * all its recipients (at most 200, all of the Chinese mainland or none) in one call, with its
 * variables `{1}`, `{2}`, ... from `data` keys `"1"`, `"2"`, .... Tencent answers a status per
 * number; a number it refused is a refused result. Opening makes no call.
 */
export class SmsTencent extends SmsBase<SmsTencentNative, SmsTencentOptions> {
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

  /** Creates the SDK's client; makes no call (a key allowed only to send may read nothing else). */
  protected open(): Promise<SmsTencentNative> {
    const { secretId, secretKey, region, endpoint, callTimeoutMs } = this.resolved();
    const url = new URL(endpoint ?? SMS_TENCENT_ENDPOINT);
    const limitMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new SmsClient({
        credential: { secretId, secretKey },
        region,
        profile: {
          httpProfile: {
            protocol: `${url.protocol}//`,
            endpoint: url.host,
            // Seconds; 0 leaves the SDK's own limit (60 s).
            ...(limitMs === 0 ? {} : { reqTimeout: limitMs / 1000 }),
          },
        },
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The SDK's client holds no connection of its own.
    return Promise.resolve();
  }

  protected async deliver(
    native: SmsTencentNative,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const request = this._requestOf(wire);
    let answer: SendSmsAnswer;
    try {
      answer = (await native.request('SendSms', request, { signal })) as SendSmsAnswer;
    } catch (e) {
      // The SDK hides why a request it gave up on failed; the signal says it.
      if (signal.aborted) {
        throw SmsTimeoutError.from(e, { connection: this.name, op: 'send' });
      }
      throw e;
    }
    return { results: this._resultsOf(wire, answer) };
  }

  protected errorClassOf(e: unknown): SmsErrorClass | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    if ('code' in e && typeof e.code === 'string' && e.code !== '') {
      return this._classOfCode(e.code);
    }
    if ('httpCode' in e && typeof e.httpCode === 'number') {
      return this.classOfStatus(e.httpCode);
    }
    // No answer: the SDK keeps only the message of the error of its HTTP library.
    if ('requestId' in e) {
      const message = 'message' in e && typeof e.message === 'string' ? e.message : '';
      return /timeout|timed out|abort/i.test(message) ? SmsTimeoutError : SmsUnavailableError;
    }
    return undefined;
  }

  /** The class of an error code: Node's socket codes, Tencent's codes, then their families. */
  private _classOfCode(code: string): SmsErrorClass {
    if (this.isNetworkCode(code)) {
      return SmsUnavailableError;
    }
    return CODES[code] ?? FAMILIES[code.split('.')[0] ?? ''] ?? SmsProviderError;
  }

  /** @throws {SmsInvalidError} with the `field`. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, op: 'send', field });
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
        throw new SmsProviderError({ connection: this.name, op: 'send' });
      }
      return this._resultOf(to, status);
    });
    const [first] = results;
    if (first?.reason !== undefined && results.every((r) => !r.isAccepted)) {
      // Every number refused for the same setup or limit: the error of its code.
      const cls = this._classOfCode(first.reason);
      throw new cls({ connection: this.name, op: 'send', reason: first.reason });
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
