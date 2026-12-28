import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsAsanakConfig`, its token in `.configure(...)`. */
export const SMS_ASANAK_CONFIG = FQN.of('SmsAsanakConfig');

/** The address of Asanak's web service when the options give none. */
export const SMS_ASANAK_BASE_URL = 'https://sms.asanak.ir';

/**
 * The options of an Asanak connection: the username and the password of its web service, which
 * Asanak takes only in the body of every call.
 */
export interface SmsAsanakOptions extends SmsOptions {
  /** The username of the web service. */
  readonly username: string;
  /** The password of the web service. */
  readonly password: string;
  /**
   * `send_to_blacklist`: whether a message also goes to a number in the blacklist (who blocked
   * advertising messages); Asanak's default when missing, which is to send.
   */
  readonly shouldSendToBlacklist?: boolean | undefined;
  /** The address of the web service; `https://sms.asanak.ir` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of an Asanak connection, `SMS_ASANAK_*`, read only when a connection uses it
 * (`.configure(SMS_ASANAK_CONFIG)`).
 */
@Config(SMS_ASANAK_CONFIG, { prefix: 'SMS_ASANAK', onDemand: true })
export class SmsAsanakConfig implements SmsAsanakOptions {
  /** `SMS_ASANAK_USERNAME`: the username of the web service. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_ASANAK_PASSWORD`: the password of the web service. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_ASANAK_SHOULD_SEND_TO_BLACKLIST`: whether numbers in the blacklist get messages; Asanak's default (they do) when missing. */
  @Field('boolean | undefined')
  shouldSendToBlacklist: boolean | undefined;
  /** `SMS_ASANAK_BASE_URL`: the address of the web service; `https://sms.asanak.ir` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_ASANAK_FROM`: the line of the texts that give none, in E.164 (`+9821...`) or 3 to 8 digits. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_ASANAK_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_ASANAK_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_ASANAK_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
