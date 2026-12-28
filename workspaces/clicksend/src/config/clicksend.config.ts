import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsClicksendConfig`, its token in `.configure(...)`. */
export const SMS_CLICKSEND_CONFIG = FQN.of('SmsClicksendConfig');

/** The address of ClickSend's API when the options give none. */
export const SMS_CLICKSEND_BASE_URL = 'https://rest.clicksend.com';

/** The options of a ClickSend connection: the API username and API key for Basic authentication. */
export interface SmsClicksendOptions extends SmsOptions {
  /** The API username of the account, the user of Basic authentication. */
  readonly username: string;
  /** The API key of the account, the password of Basic authentication. */
  readonly apiKey: string;
  /** `source` of every message: the name of the sending application, for ClickSend's reports. */
  readonly source?: string | undefined;
  /** The address of the API; `https://rest.clicksend.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address ClickSend posts the delivery receipts to: the query parameter
   * `secret` of that address, checked by `report` (ClickSend documents no signature).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a ClickSend connection, `SMS_CLICKSEND_*`, read only when a connection uses it
 * (`.configure(SMS_CLICKSEND_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_CLICKSEND_CONFIG, { prefix: 'SMS_CLICKSEND', onDemand: true })
export class SmsClicksendConfig implements SmsClicksendOptions {
  /** `SMS_CLICKSEND_USERNAME`: the API username. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_CLICKSEND_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_CLICKSEND_SOURCE`: the name of the sending application; none when missing. */
  @Field('leyyo.core.PlainText | undefined')
  source: string | undefined;
  /** `SMS_CLICKSEND_BASE_URL`: the address of the API; `https://rest.clicksend.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_CLICKSEND_REPORT_SECRET`: the secret of the address of the delivery receipts. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_CLICKSEND_FROM`: the sender of the messages that give none (a number, an alpha tag). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_CLICKSEND_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_CLICKSEND_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_CLICKSEND_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
