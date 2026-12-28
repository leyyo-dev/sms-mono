import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsJusibeConfig`, its token in `.configure(...)`. */
export const SMS_JUSIBE_CONFIG = FQN.of('SmsJusibeConfig');

/** The address of Jusibe's API when the options give none. */
export const SMS_JUSIBE_BASE_URL = 'https://jusibe.com/smsapi';

/**
 * The options of a Jusibe connection: the public key and the access token of the account, shown on
 * the "API Keys" page of its control panel and sent as the username and password of Basic.
 */
export interface SmsJusibeOptions extends SmsOptions {
  /** The public key of the account, the username of Basic. */
  readonly publicKey: string;
  /** The access token of the account, the password of Basic. */
  readonly accessToken: string;
  /** The address of the API; `https://jusibe.com/smsapi` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Jusibe connection, `SMS_JUSIBE_*`, read only when a connection uses it
 * (`.configure(SMS_JUSIBE_CONFIG)`).
 */
@Config(SMS_JUSIBE_CONFIG, { prefix: 'SMS_JUSIBE', onDemand: true })
export class SmsJusibeConfig implements SmsJusibeOptions {
  /** `SMS_JUSIBE_PUBLIC_KEY`: the public key of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  publicKey!: string;
  /** `SMS_JUSIBE_ACCESS_TOKEN`: the access token of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  accessToken!: string;
  /** `SMS_JUSIBE_BASE_URL`: the address of the API; `https://jusibe.com/smsapi` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_JUSIBE_FROM`: the sender ID of the messages that give none; Jusibe needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_JUSIBE_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_JUSIBE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_JUSIBE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
