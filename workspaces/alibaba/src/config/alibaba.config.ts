import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';

/** The FQN of `SmsAlibabaConfig`, its token in `.configure(...)`. */
export const SMS_ALIBABA_CONFIG = 'leyyo.sms.alibaba.SmsAlibabaConfig';

/** The address of the SMS API in the Chinese mainland (China site accounts), when the options give none. */
export const SMS_ALIBABA_BASE_URL = 'https://dysmsapi.aliyuncs.com/';

/**
 * The address of the SMS API in Singapore (`ap-southeast-1`), the one of international accounts;
 * Alibaba Cloud says it is reachable from everywhere.
 */
export const SMS_ALIBABA_SINGAPORE_BASE_URL = 'https://dysmsapi.ap-southeast-1.aliyuncs.com/';

/** The address of the SMS API in Indonesia, Jakarta (`ap-southeast-5`). */
export const SMS_ALIBABA_JAKARTA_BASE_URL = 'https://dysmsapi.ap-southeast-5.aliyuncs.com/';

/** The address of the SMS API in Germany, Frankfurt (`eu-central-1`). */
export const SMS_ALIBABA_FRANKFURT_BASE_URL = 'https://dysmsapi.eu-central-1.aliyuncs.com/';

/** `Type` of `SendMessageToGlobe`: a verification code, a notification or a promotion. */
export type SmsAlibabaMessageType = 'OTP' | 'NOTIFY' | 'MKT';

/**
 * The operation a template goes through: `send-sms` is `SendSms` (2017-05-25), the one of China
 * site accounts; `send-message-with-template` is `SendMessageWithTemplate` (2018-05-01), which
 * sends the templates of the international console to the Chinese mainland only.
 */
export type SmsAlibabaTemplateApi = 'send-sms' | 'send-message-with-template';

/**
 * The options of an Alibaba Cloud SMS connection: an AccessKey pair of a RAM user allowed to send
 * (`dysms:SendSms` or `dysms:SendMessageWithTemplate`, `dysms:SendMessageToGlobe`), the address of the region, and the approved
 * signature (`SignName`) of the template messages. Opening makes no call, so `connectTimeoutMs` is
 * not used.
 */
export interface SmsAlibabaOptions extends SmsOptions {
  /** The AccessKey id. */
  readonly accessKeyId: string;
  /** The AccessKey secret. */
  readonly accessKeySecret: string;
  /**
   * The address of the region's API: `https://dysmsapi.aliyuncs.com/` (Chinese mainland) when
   * missing; the package exports Singapore's, Jakarta's and Frankfurt's.
   */
  readonly baseUrl?: string | undefined;
  /**
   * `SignName` of `SendSms`, `From` of `SendMessageWithTemplate`: the approved signature a
   * template message goes out with. A message with a template is refused without it.
   */
  readonly signName?: string | undefined;
  /**
   * `SmsUpExtendCode` of `SendSms` and of `SendMessageWithTemplate`: the extension code for
   * replies; the signature's own when missing.
   */
  readonly smsUpExtendCode?: string | undefined;
  /** `Type` of `SendMessageToGlobe` (a text): `OTP`, `NOTIFY` or `MKT`; Alibaba's default when missing. */
  readonly messageType?: SmsAlibabaMessageType | undefined;
  /**
   * The operation a template goes through: `send-sms` (`SendSms`, 2017-05-25) when missing;
   * `send-message-with-template` (`SendMessageWithTemplate`, 2018-05-01) for an international-site
   * account that sends its templates to the Chinese mainland: one recipient per call, `+86`
   * numbers only, `signName` as its `From`.
   */
  readonly templateApi?: SmsAlibabaTemplateApi | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an Alibaba Cloud SMS connection, `SMS_ALIBABA_*`, read only when a connection uses
 * it (`.configure(SMS_ALIBABA_CONFIG)`). The driver uses no SDK.
 */
@Config(SMS_ALIBABA_CONFIG, { prefix: 'SMS_ALIBABA', onDemand: true })
export class SmsAlibabaConfig implements SmsAlibabaOptions {
  /** `SMS_ALIBABA_ACCESS_KEY_ID`: the AccessKey id. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  accessKeyId!: string;
  /** `SMS_ALIBABA_ACCESS_KEY_SECRET`: the AccessKey secret. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  accessKeySecret!: string;
  /** `SMS_ALIBABA_BASE_URL`: the address of the region's API; the Chinese mainland's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_ALIBABA_SIGN_NAME`: the approved signature of the template messages. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  signName: string | undefined;
  /** `SMS_ALIBABA_SMS_UP_EXTEND_CODE`: the extension code for replies of template messages. */
  @Field('leyyo.core.PlainText | undefined')
  smsUpExtendCode: string | undefined;
  /** `SMS_ALIBABA_MESSAGE_TYPE`: `Type` of a text: `OTP`, `NOTIFY` or `MKT`. */
  @Field("'OTP' | 'NOTIFY' | 'MKT' | undefined")
  messageType: SmsAlibabaMessageType | undefined;
  /**
   * `SMS_ALIBABA_TEMPLATE_API`: the operation a template goes through, `send-sms` or
   * `send-message-with-template`; `send-sms` when missing.
   */
  @Field("'send-sms' | 'send-message-with-template' | undefined")
  templateApi: SmsAlibabaTemplateApi | undefined;
  /** `SMS_ALIBABA_FROM`: the sender id of the texts that give none. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_ALIBABA_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_ALIBABA_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_ALIBABA_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_ALIBABA_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
