import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsKwtsmsConfig`, its token in `.configure(...)`. */
export const SMS_KWTSMS_CONFIG = FQN.of('SmsKwtsmsConfig');

/** The address of kwtSMS's API when the options give none. */
export const SMS_KWTSMS_BASE_URL = 'https://www.kwtsms.com';

/**
 * The options of a kwtSMS connection: the API username and the API password, both shown on the API
 * information page of the account (not its login, not its mobile number) and sent in the JSON body
 * of every call. kwtSMS needs a sender (`from`) for every message.
 */
export interface SmsKwtsmsOptions extends SmsOptions {
  /** The API username of the account. */
  readonly username: string;
  /** The API password of the account. */
  readonly password: string;
  /** The address of the API; `https://www.kwtsms.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a kwtSMS connection, `SMS_KWTSMS_*`, read only when a connection uses it
 * (`.configure(SMS_KWTSMS_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_KWTSMS_CONFIG, { prefix: 'SMS_KWTSMS', onDemand: true })
export class SmsKwtsmsConfig implements SmsKwtsmsOptions {
  /** `SMS_KWTSMS_USERNAME`: the API username of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_KWTSMS_PASSWORD`: the API password of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_KWTSMS_BASE_URL`: the address of the API; `https://www.kwtsms.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_KWTSMS_FROM`: the sender id of the messages that give none, case-sensitive; kwtSMS needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_KWTSMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_KWTSMS_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_KWTSMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
