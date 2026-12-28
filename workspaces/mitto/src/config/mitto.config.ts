import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsMittoConfig`, its token in `.configure(...)`. */
export const SMS_MITTO_CONFIG = FQN.of('SmsMittoConfig');

/** The address of Mitto's SMS API when the options give none. */
export const SMS_MITTO_BASE_URL = 'https://rest.mittoapi.com';

/**
 * The options of a Mitto connection: the API key of the account, sent in `X-Mitto-API-Key`, and
 * the optional callback address of `POST /sms`.
 */
export interface SmsMittoOptions extends SmsOptions {
  /** The API key of the account, sent in the header `X-Mitto-API-Key`. */
  readonly apiKey: string;
  /**
   * `callback`: the address Mitto sends the delivery reports of every message to; the callback
   * address of the account when missing.
   */
  readonly callbackUrl?: string | undefined;
  /**
   * The address of the API; `https://rest.mittoapi.com` when missing (a regional host such as
   * `https://rest-fra.mittoapi.net`, a proxy, a test).
   */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the callback address: the query parameter `secret` of that address, checked by
   * `report` (Mitto signs no delivery report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Mitto connection, `SMS_MITTO_*`, read only when a connection uses it
 * (`.configure(SMS_MITTO_CONFIG)`).
 */
@Config(SMS_MITTO_CONFIG, { prefix: 'SMS_MITTO', onDemand: true })
export class SmsMittoConfig implements SmsMittoOptions {
  /** `SMS_MITTO_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_MITTO_CALLBACK_URL`: where Mitto sends the delivery reports; the account's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_MITTO_BASE_URL`: the address of the API; `https://rest.mittoapi.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_MITTO_FROM`: the sender of the messages that give none; Mitto needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_MITTO_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_MITTO_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_MITTO_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_MITTO_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
