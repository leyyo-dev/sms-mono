import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsUnisenderConfig`, its token in `.configure(...)`. */
export const SMS_UNISENDER_CONFIG = FQN.of('SmsUnisenderConfig');

/** The address of Unisender's API when the options give none. */
export const SMS_UNISENDER_BASE_URL = 'https://api.unisender.com';

/**
 * The options of a Unisender connection: the API key of the account, sent as `api_key` in the
 * body of every call and used to check the `auth` of the webhook notifications.
 */
export interface SmsUnisenderOptions extends SmsOptions {
  /** The API key of the account, under "Интеграция и API" of its settings. */
  readonly apiKey: string;
  /** The address of the API; `https://api.unisender.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Unisender connection, `SMS_UNISENDER_*`, read only when a connection uses it
 * (`.configure(SMS_UNISENDER_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_UNISENDER_CONFIG, { prefix: 'SMS_UNISENDER', onDemand: true })
export class SmsUnisenderConfig implements SmsUnisenderOptions {
  /** `SMS_UNISENDER_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_UNISENDER_BASE_URL`: the address of the API; `https://api.unisender.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_UNISENDER_FROM`: the sender (alpha name) of the messages that give none, registered through Unisender; it needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_UNISENDER_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_UNISENDER_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_UNISENDER_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
