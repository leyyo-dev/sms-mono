import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `Sms1s2uConfig`, its token in `.configure(...)`. */
export const SMS_1S2U_CONFIG = FQN.of('Sms1s2uConfig');

/** The address of 1s2u's API when the options give none. */
export const SMS_1S2U_BASE_URL = 'https://api.1s2u.io';

/**
 * The options of a 1s2u connection: the username and the password of the account, sent in the form
 * body of every call, never in an address.
 */
export interface Sms1s2uOptions extends SmsOptions {
  /** The username of the account. */
  readonly username: string;
  /** The password of the account. */
  readonly password: string;
  /** The address of the API; `https://api.1s2u.io` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the webhook address 1s2u posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a 1s2u connection, `SMS_1S2U_*`, read only when a connection uses it
 * (`.configure(SMS_1S2U_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_1S2U_CONFIG, { prefix: 'SMS_1S2U', onDemand: true })
export class Sms1s2uConfig implements Sms1s2uOptions {
  /** `SMS_1S2U_USERNAME`: the username of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_1S2U_PASSWORD`: the password of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_1S2U_BASE_URL`: the address of the API; `https://api.1s2u.io` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_1S2U_FROM`: the sender of the messages that give none; 1s2u needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_1S2U_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_1S2U_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_1S2U_REPORT_SECRET`: the secret of the webhook address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_1S2U_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
