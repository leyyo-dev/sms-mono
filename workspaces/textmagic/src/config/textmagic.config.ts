import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsTextmagicConfig`, its token in `.configure(...)`. */
export const SMS_TEXTMAGIC_CONFIG = FQN.of('SmsTextmagicConfig');

/** The address of Textmagic's REST API when the options give none. */
export const SMS_TEXTMAGIC_BASE_URL = 'https://rest.textmagic.com';

/**
 * The options of a Textmagic connection: the user name of the account and an API key of its REST
 * API v2 (`X-TM-Username`, `X-TM-Key`), made on the API settings page of Textmagic.
 */
export interface SmsTextmagicOptions extends SmsOptions {
  /** The user name of the Textmagic account; sent as `X-TM-Username`. */
  readonly username: string;
  /** An API key of the REST API v2 (a v1 key does not work); sent as `X-TM-Key`. */
  readonly apiKey: string;
  /** The address of the API; `https://rest.textmagic.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address Textmagic posts the delivery status callbacks to: the query
   * parameter `secret` of that address, checked by `report` (Textmagic signs no callback).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Textmagic connection, `SMS_TEXTMAGIC_*`, read only when a connection uses it
 * (`.configure(SMS_TEXTMAGIC_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_TEXTMAGIC_CONFIG, { prefix: 'SMS_TEXTMAGIC', onDemand: true })
export class SmsTextmagicConfig implements SmsTextmagicOptions {
  /** `SMS_TEXTMAGIC_USERNAME`: the user name of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_TEXTMAGIC_API_KEY`: an API key of the REST API v2. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_TEXTMAGIC_BASE_URL`: the address of the API; `https://rest.textmagic.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_TEXTMAGIC_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /**
   * `SMS_TEXTMAGIC_FROM`: the sender of the messages that give none (a sender id or a number of
   * the account); the account's default sender when missing.
   */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_TEXTMAGIC_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_TEXTMAGIC_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_TEXTMAGIC_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
