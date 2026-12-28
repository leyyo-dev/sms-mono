import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsTurbosmsConfig`, its token in `.configure(...)`. */
export const SMS_TURBOSMS_CONFIG = FQN.of('SmsTurbosmsConfig');

/** The address of TurboSMS's API when the options give none. */
export const SMS_TURBOSMS_BASE_URL = 'https://api.turbosms.ua';

/**
 * The options of a TurboSMS connection: the authentication key of the account, made when "HTTP
 * API" is turned on in its API settings, sent in `Authorization`.
 */
export interface SmsTurbosmsOptions extends SmsOptions {
  /** The authentication key of the account, sent as `Authorization: Bearer <token>`. */
  readonly token: string;
  /** The address of the API; `https://api.turbosms.ua` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret security key set on the webhook in the account, with which `report` checks the
   * `signature` of the delivery events (the SHA1 of this key and the event's `id`).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a TurboSMS connection, `SMS_TURBOSMS_*`, read only when a connection uses it
 * (`.configure(SMS_TURBOSMS_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_TURBOSMS_CONFIG, { prefix: 'SMS_TURBOSMS', onDemand: true })
export class SmsTurbosmsConfig implements SmsTurbosmsOptions {
  /** `SMS_TURBOSMS_TOKEN`: the authentication key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  token!: string;
  /** `SMS_TURBOSMS_BASE_URL`: the address of the API; `https://api.turbosms.ua` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_TURBOSMS_FROM`: the sender (alpha name) of the messages that give none, active in the account; TurboSMS needs one for a text. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_TURBOSMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_TURBOSMS_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_TURBOSMS_REPORT_SECRET`: the secret security key of the webhook, which signs the events. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_TURBOSMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
