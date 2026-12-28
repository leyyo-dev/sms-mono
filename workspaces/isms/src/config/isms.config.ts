import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsIsmsConfig`, its token in `.configure(...)`. */
export const SMS_ISMS_CONFIG = FQN.of('SmsIsmsConfig');

/** The address of iSMS's API when the options give none. */
export const SMS_ISMS_BASE_URL = 'https://www.isms.com.my';

/**
 * The options of an iSMS connection: the username and the password of the account, sent in the body
 * of every call. iSMS takes calls only from the IP addresses whitelisted on the account.
 */
export interface SmsIsmsOptions extends SmsOptions {
  /** `un`: the username of the iSMS account. */
  readonly username: string;
  /** `pwd`: the password of the iSMS account. */
  readonly password: string;
  /**
   * `agreedterm=YES` on every message: you accept the terms and conditions of iSMS. iSMS refuses
   * the messages (`-1013`) until the account has accepted them; the driver never accepts them on
   * its own. Off when missing.
   */
  readonly agreedTerm?: boolean | undefined;
  /**
   * The secret of the callback address set in the account: the query parameter `secret` of that
   * address, checked by `report` (iSMS signs no delivery report).
   */
  readonly reportSecret?: string | undefined;
  /** The address of the API; `https://www.isms.com.my` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of an iSMS connection, `SMS_ISMS_*`, read only when a connection uses it
 * (`.configure(SMS_ISMS_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_ISMS_CONFIG, { prefix: 'SMS_ISMS', onDemand: true })
export class SmsIsmsConfig implements SmsIsmsOptions {
  /** `SMS_ISMS_USERNAME`: the username of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_ISMS_PASSWORD`: the password of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_ISMS_AGREED_TERM`: you accept the terms and conditions of iSMS; off when missing. */
  @Field('boolean | undefined')
  agreedTerm: boolean | undefined;
  /** `SMS_ISMS_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_ISMS_BASE_URL`: the address of the API; `https://www.isms.com.my` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_ISMS_FROM`: the registered sender ID of the messages that give none; the number iSMS assigns when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_ISMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_ISMS_EAGER`: the connection opens at start; off when missing (it opens on its
   * first send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_ISMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
