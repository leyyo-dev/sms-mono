import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsNetgsmConfig`, its token in `.configure(...)`. */
export const SMS_NETGSM_CONFIG = FQN.of('SmsNetgsmConfig');

/** The address of Netgsm's API (its v3 SMS and authorization APIs) when the options give none. */
export const SMS_NETGSM_BASE_URL = 'https://ext-api.netgsm.com.tr';

/** The address of Netgsm's sandbox, which takes the same calls and sends nothing. */
export const SMS_NETGSM_SANDBOX_URL = 'https://ext-sandbox.netgsm.com.tr';

/** The İYS filter of a commercial message (`iysFilter`); `NONE` for an informational one. */
export type SmsNetgsmIysFilter = 'NONE' | 'BRAND' | 'RETAILER' | 'BRAND_AND_RETAILER';

/** The character set of the texts (`encoding`). */
export type SmsNetgsmEncoding = 'DEFAULT' | 'TURKISH' | 'UNICODE';

/**
 * The options of a Netgsm connection: the user (the subscriber number or an API sub-user) and its
 * password, exchanged for a token of the authorization API.
 */
export interface SmsNetgsmOptions extends SmsOptions {
  /** The user name: the subscriber number (`312XXXXXXX`) or an API sub-user. */
  readonly username: string;
  /** The password of the user. */
  readonly password: string;
  /**
   * `iysFilter`: the İYS consent filter of commercial messages (`BRAND`, `RETAILER`,
   * `BRAND_AND_RETAILER`); `NONE` (Netgsm's default) for informational messages.
   */
  readonly iysFilter?: SmsNetgsmIysFilter | undefined;
  /**
   * `encoding`: the character set of every text; chosen from the text when missing (`DEFAULT`
   * for GSM-7, `TURKISH` when only Turkish letters are outside it, else `UNICODE`).
   */
  readonly encoding?: SmsNetgsmEncoding | undefined;
  /** `partnerCode`: the partner (dealer) code Netgsm records with the sending. */
  readonly partnerCode?: string | undefined;
  /** `appName`: the name of the sending application Netgsm records. */
  readonly appName?: string | undefined;
  /** The address of the API; `https://ext-api.netgsm.com.tr` when missing (the sandbox, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address Netgsm posts the delivery reports to: the query parameter `secret`
   * of the address registered with `POST /sms/v3/webhooks/report`, checked by `report` (Netgsm
   * signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Netgsm connection, `SMS_NETGSM_*`, read only when a connection uses it
 * (`.configure(SMS_NETGSM_CONFIG)`).
 */
@Config(SMS_NETGSM_CONFIG, { prefix: 'SMS_NETGSM', onDemand: true })
export class SmsNetgsmConfig implements SmsNetgsmOptions {
  /** `SMS_NETGSM_USERNAME`: the subscriber number or an API sub-user. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_NETGSM_PASSWORD`: the password of the user. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_NETGSM_IYS_FILTER`: the İYS filter of commercial messages; `NONE` when missing. */
  @Field("'NONE' | 'BRAND' | 'RETAILER' | 'BRAND_AND_RETAILER' | undefined")
  iysFilter: SmsNetgsmIysFilter | undefined;
  /** `SMS_NETGSM_ENCODING`: the character set of every text; chosen from the text when missing. */
  @Field("'DEFAULT' | 'TURKISH' | 'UNICODE' | undefined")
  encoding: SmsNetgsmEncoding | undefined;
  /** `SMS_NETGSM_PARTNER_CODE`: the partner code Netgsm records. */
  @Field('leyyo.core.PlainText | undefined')
  partnerCode: string | undefined;
  /** `SMS_NETGSM_APP_NAME`: the name of the sending application. */
  @Field('leyyo.core.PlainText | undefined')
  appName: string | undefined;
  /** `SMS_NETGSM_BASE_URL`: the address of the API; `https://ext-api.netgsm.com.tr` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_NETGSM_FROM`: the sender of the messages that give none (an approved header). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_NETGSM_CALL_TIMEOUT_MS`: how long one send may take, the login included; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_NETGSM_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_NETGSM_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_NETGSM_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
