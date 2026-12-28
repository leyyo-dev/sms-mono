import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsTencentConfig`, its token in `.configure(...)`. */
export const SMS_TENCENT_CONFIG = FQN.of('SmsTencentConfig');

/** The address of Tencent Cloud SMS's API (the nearest access point) when the options give none. */
export const SMS_TENCENT_ENDPOINT = 'https://sms.tencentcloudapi.com';

/** The address of the API on the international site (Tencent Cloud International accounts). */
export const SMS_TENCENT_INTL_ENDPOINT = 'https://sms.intl.tencentcloudapi.com';

/**
 * The options of a Tencent Cloud SMS connection: an API key (SecretId and SecretKey) of a CAM user
 * allowed `sms:SendSms`, the region, the SMS application (`SmsSdkAppId`) and, for the Chinese
 * mainland, the approved signature. Opening makes no call, so `connectTimeoutMs` is not used.
 */
export interface SmsTencentOptions extends SmsOptions {
  /** The SecretId of the API key. */
  readonly secretId: string;
  /** The SecretKey of the API key. */
  readonly secretKey: string;
  /**
   * The region of the request: `ap-guangzhou`, `ap-beijing`, `ap-nanjing` on the Chinese site;
   * `ap-singapore` or `eu-frankfurt` on the international one.
   */
  readonly region: string;
  /** `SmsSdkAppId`: the SMS application of the console (`1400006666`). */
  readonly smsSdkAppId: string;
  /**
   * `SignName`: the approved signature (its text, not its id); required to the Chinese mainland,
   * optional elsewhere.
   */
  readonly signName?: string | undefined;
  /** `ExtendCode`: the extension of the sender number, when Tencent opened it for the account. */
  readonly extendCode?: string | undefined;
  /**
   * The address of the API; `https://sms.tencentcloudapi.com` when missing,
   * `https://sms.intl.tencentcloudapi.com` for an international account (or a test server).
   */
  readonly endpoint?: string | undefined;
  /**
   * The secret of the address Tencent posts the status callbacks to: the query parameter `secret`
   * of that address, checked by `report` (Tencent documents no signature of the callback).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Tencent Cloud SMS connection, `SMS_TENCENT_*`, read only when a connection uses
 * it (`.configure(SMS_TENCENT_CONFIG)`). The driver uses no SDK.
 */
@Config(SMS_TENCENT_CONFIG, { prefix: 'SMS_TENCENT', onDemand: true })
export class SmsTencentConfig implements SmsTencentOptions {
  /** `SMS_TENCENT_SECRET_ID`: the SecretId of the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  secretId!: string;
  /** `SMS_TENCENT_SECRET_KEY`: the SecretKey of the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  secretKey!: string;
  /** `SMS_TENCENT_REGION`: the region of the request. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  region!: string;
  /** `SMS_TENCENT_SMS_SDK_APP_ID`: the SMS application of the console. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  smsSdkAppId!: string;
  /** `SMS_TENCENT_SIGN_NAME`: the approved signature; required to the Chinese mainland. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  signName: string | undefined;
  /** `SMS_TENCENT_EXTEND_CODE`: the extension of the sender number. */
  @Field('leyyo.core.PlainText | undefined')
  extendCode: string | undefined;
  /** `SMS_TENCENT_ENDPOINT`: the address of the API; the nearest access point when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  endpoint: string | undefined;
  /** `SMS_TENCENT_REPORT_SECRET`: the secret of the address of the status callbacks. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_TENCENT_FROM`: the sender id (`SenderId`) of the messages to other countries that give none. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_TENCENT_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_TENCENT_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_TENCENT_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
