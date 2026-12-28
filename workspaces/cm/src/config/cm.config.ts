import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsCmConfig`, its token in `.configure(...)`. */
export const SMS_CM_CONFIG = FQN.of('SmsCmConfig');

/** The address of CM.com's Business Messaging gateway when the options give none. */
export const SMS_CM_BASE_URL = 'https://gw.messaging.cm.com';

/**
 * The options of a CM.com connection: the product token of the account, sent as the header
 * `X-CM-PRODUCTTOKEN` of every send.
 */
export interface SmsCmOptions extends SmsOptions {
  /** The product token of the account (a GUID with its hyphens), shown in the Channels app. */
  readonly productToken: string;
  /** The address of the gateway; `https://gw.messaging.cm.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address CM.com posts the status reports to: the query parameter `secret` of
   * that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a CM.com connection, `SMS_CM_*`, read only when a connection uses it
 * (`.configure(SMS_CM_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_CM_CONFIG, { prefix: 'SMS_CM', onDemand: true })
export class SmsCmConfig implements SmsCmOptions {
  /** `SMS_CM_PRODUCT_TOKEN`: the product token of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  productToken!: string;
  /** `SMS_CM_BASE_URL`: the address of the gateway; `https://gw.messaging.cm.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_CM_REPORT_SECRET`: the secret of the address of the status reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_CM_FROM`: the sender of the messages that give none (a sender id, a number). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_CM_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_CM_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_CM_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
