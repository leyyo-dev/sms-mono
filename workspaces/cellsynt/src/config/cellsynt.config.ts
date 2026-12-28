import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsCellsyntConfig`, its token in `.configure(...)`. */
export const SMS_CELLSYNT_CONFIG = FQN.of('SmsCellsyntConfig');

/** The address of Cellsynt's SMS gateway when the options give none. */
export const SMS_CELLSYNT_BASE_URL = 'https://se-1.cellsynt.net';

/**
 * The options of a Cellsynt connection: the account's user name and password, both sent in the
 * form body of every send (never in the address).
 */
export interface SmsCellsyntOptions extends SmsOptions {
  /** The user name of the account, received when the account was set up. */
  readonly username: string;
  /** The password of the account. */
  readonly password: string;
  /** The address of the gateway; `https://se-1.cellsynt.net` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address the provider calls with the delivery reports: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Cellsynt connection, `SMS_CELLSYNT_*`, read only when a connection uses it
 * (`.configure(SMS_CELLSYNT_CONFIG)`).
 */
@Config(SMS_CELLSYNT_CONFIG, { prefix: 'SMS_CELLSYNT', onDemand: true })
export class SmsCellsyntConfig implements SmsCellsyntOptions {
  /** `SMS_CELLSYNT_USERNAME`: the user name of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_CELLSYNT_PASSWORD`: the password of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_CELLSYNT_BASE_URL`: the address of the gateway; `https://se-1.cellsynt.net` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_CELLSYNT_FROM`: the sender of the messages that give none; the account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_CELLSYNT_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_CELLSYNT_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_CELLSYNT_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_CELLSYNT_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
