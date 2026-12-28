import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsHuaweiConfig`, its token in `.configure(...)`. */
export const SMS_HUAWEI_CONFIG = FQN.of('SmsHuaweiConfig');

/** The address of MSGSMS in Singapore (`ap-southeast-1`), the one of international accounts. */
export const SMS_HUAWEI_SINGAPORE_BASE_URL = 'https://smsapi.ap-southeast-1.myhuaweicloud.com:443';

/** The address of MSGSMS in Beijing 4 (`cn-north-4`), the one of Chinese site accounts. */
export const SMS_HUAWEI_BEIJING_BASE_URL = 'https://smsapi.cn-north-4.myhuaweicloud.com:443';

/** The most numbers of `to` of one `batchSendSms`. */
export const SMS_HUAWEI_MAX_RECIPIENTS = 500;

/**
 * The options of a Huawei Cloud Message & SMS (MSGSMS) connection: the App Key and App Secret of
 * an SMS application, the application's access address, and the channel number of the signature
 * the templates go out with. The channel number (`csms12345678`, `isms...`) is no sender id of the
 * base (at most 11 characters), so it is an option of its own and `from` is not used. Opening
 * makes no call, so `connectTimeoutMs` is not used.
 */
export interface SmsHuaweiOptions extends SmsOptions {
  /** The App Key of the SMS application. */
  readonly appKey: string;
  /** The App Secret of the SMS application. */
  readonly appSecret: string;
  /**
   * The access address of the application, as the console shows it:
   * `SMS_HUAWEI_SINGAPORE_BASE_URL` (international) or `SMS_HUAWEI_BEIJING_BASE_URL` (Chinese
   * site).
   */
  readonly baseUrl: string;
  /** `from` of `batchSendSms`: the channel number of the signature (`csms12345678`). */
  readonly channel: string;
  /**
   * `signature`: the signature name, only for a general template of the Chinese mainland whose
   * channel has several signatures.
   */
  readonly signature?: string | undefined;
  /** `statusCallback`: the address Huawei posts the status reports to; none when missing. */
  readonly statusCallback?: string | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Huawei Cloud MSGSMS connection, `SMS_HUAWEI_*`, read only when a connection uses
 * it (`.configure(SMS_HUAWEI_CONFIG)`). The driver uses no SDK.
 */
@Config(SMS_HUAWEI_CONFIG, { prefix: 'SMS_HUAWEI', onDemand: true })
export class SmsHuaweiConfig implements SmsHuaweiOptions {
  /** `SMS_HUAWEI_APP_KEY`: the App Key of the SMS application. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  appKey!: string;
  /** `SMS_HUAWEI_APP_SECRET`: the App Secret of the SMS application. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  appSecret!: string;
  /** `SMS_HUAWEI_BASE_URL`: the access address of the application. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  baseUrl!: string;
  /** `SMS_HUAWEI_CHANNEL`: the channel number of the signature. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  channel!: string;
  /** `SMS_HUAWEI_SIGNATURE`: the signature name of a general template (Chinese mainland). */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  signature: string | undefined;
  /** `SMS_HUAWEI_STATUS_CALLBACK`: the address of the status reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  statusCallback: string | undefined;
  /** `SMS_HUAWEI_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_HUAWEI_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_HUAWEI_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_HUAWEI_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
