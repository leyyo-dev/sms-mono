import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmsruConfig`, its token in `.configure(...)`. */
export const SMS_SMSRU_CONFIG = FQN.of('SmsSmsruConfig');

/** The address of SMS.ru's HTTP API when the options give none. */
export const SMS_SMSRU_BASE_URL = 'https://sms.ru';

/**
 * The options of an SMS.ru connection: the `api_id` of the account (on the main page of its
 * personal account), sent in the form body of every call, never in the address.
 */
export interface SmsSmsruOptions extends SmsOptions {
  /** The `api_id` of the account; sent in the form body of every call. */
  readonly apiId: string;
  /** The address of the API: `https://sms.ru` when missing; a proxy or a test. */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address SMS.ru calls with the delivery reports (the callback handler added
   * with `callback/add`): its query parameter `secret`, checked by `report` (SMS.ru signs no
   * callback).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an SMS.ru connection, `SMS_SMSRU_*`, read only when a connection uses it
 * (`.configure(SMS_SMSRU_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SMSRU_CONFIG, { prefix: 'SMS_SMSRU', onDemand: true })
export class SmsSmsruConfig implements SmsSmsruOptions {
  /** `SMS_SMSRU_API_ID`: the `api_id` of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiId!: string;
  /** `SMS_SMSRU_BASE_URL`: the address of the API; `https://sms.ru` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSRU_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSRU_FROM`: the sender of the messages that give none (an approved sender name); the account's default sender when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SMSRU_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSRU_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSRU_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
