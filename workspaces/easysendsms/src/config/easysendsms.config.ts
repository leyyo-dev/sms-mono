import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsEasysendsmsConfig`, its token in `.configure(...)`. */
export const SMS_EASYSENDSMS_CONFIG = FQN.of('SmsEasysendsmsConfig');

/** The address of EasySendSMS's REST API when the options give none. */
export const SMS_EASYSENDSMS_BASE_URL = 'https://restapi.easysendsms.app';

/**
 * The options of an EasySendSMS connection: the API key of the account, sent as the header
 * `apikey` of every call. EasySendSMS needs a sender (`from`) for every message.
 */
export interface SmsEasysendsmsOptions extends SmsOptions {
  /** The API key of the account, sent as the header `apikey`. */
  readonly apiKey: string;
  /** The address of the API; `https://restapi.easysendsms.app` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address EasySendSMS posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an EasySendSMS connection, `SMS_EASYSENDSMS_*`, read only when a connection uses
 * it (`.configure(SMS_EASYSENDSMS_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_EASYSENDSMS_CONFIG, { prefix: 'SMS_EASYSENDSMS', onDemand: true })
export class SmsEasysendsmsConfig implements SmsEasysendsmsOptions {
  /** `SMS_EASYSENDSMS_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_EASYSENDSMS_BASE_URL`: the address of the API; `https://restapi.easysendsms.app` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_EASYSENDSMS_FROM`: the sender of the messages that give none; EasySendSMS needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_EASYSENDSMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_EASYSENDSMS_EAGER`: the connection opens at start; off when missing (it opens on its
   * first send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_EASYSENDSMS_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_EASYSENDSMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
