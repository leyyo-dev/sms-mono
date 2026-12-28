import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsMoceanConfig`, its token in `.configure(...)`. */
export const SMS_MOCEAN_CONFIG = FQN.of('SmsMoceanConfig');

/** The address of Mocean's REST API when the options give none. */
export const SMS_MOCEAN_BASE_URL = 'https://rest.moceanapi.com';

/**
 * The options of a MoceanSMS connection: an API token of the account (`Authorization: Bearer`),
 * or the API key and secret of the older authentication, sent in the form of every send.
 */
export interface SmsMoceanOptions extends SmsOptions {
  /** An API token of the account (API Account, Generate Token); instead of `apiKey` and `apiSecret`. */
  readonly apiToken?: string | undefined;
  /** `mocean-api-key`: the API key of the account; instead of `apiToken`. */
  readonly apiKey?: string | undefined;
  /** `mocean-api-secret`: the API secret of the account, with `apiKey`. */
  readonly apiSecret?: string | undefined;
  /** The address of the API; `https://rest.moceanapi.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * `mocean-dlr-url`: where Mocean sends the delivery reports; with it every send asks for them
   * (`mocean-dlr-mask=1`), without it none.
   */
  readonly notifyUrl?: string | undefined;
  /**
   * The secret of the address the provider sends the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a MoceanSMS connection, `SMS_MOCEAN_*`, read only when a connection uses it
 * (`.configure(SMS_MOCEAN_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_MOCEAN_CONFIG, { prefix: 'SMS_MOCEAN', onDemand: true })
export class SmsMoceanConfig implements SmsMoceanOptions {
  /** `SMS_MOCEAN_API_TOKEN`: an API token of the account; instead of the key and secret. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiToken: string | undefined;
  /** `SMS_MOCEAN_API_KEY`: the API key of the account; instead of the token. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  apiKey: string | undefined;
  /** `SMS_MOCEAN_API_SECRET`: the API secret of the account. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiSecret: string | undefined;
  /** `SMS_MOCEAN_BASE_URL`: the address of the API; `https://rest.moceanapi.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_MOCEAN_NOTIFY_URL`: where Mocean sends the delivery reports; none when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  notifyUrl: string | undefined;
  /** `SMS_MOCEAN_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_MOCEAN_FROM`: the sender of the messages that give none (a sender id, a number). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_MOCEAN_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_MOCEAN_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_MOCEAN_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
