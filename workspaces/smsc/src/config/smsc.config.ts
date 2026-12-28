import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmscConfig`, its token in `.configure(...)`. */
export const SMS_SMSC_CONFIG = FQN.of('SmsSmscConfig');

/** The address of SMSC's API when the options give none. */
export const SMS_SMSC_BASE_URL = 'https://smsc.ua';

/**
 * The options of an SMSC connection: an API key of the account, or its login and API password.
 * They go in the form body of every call, never in an address.
 */
export interface SmsSmscOptions extends SmsOptions {
  /** An API key of the account (`apikey`); used alone, the login and password are not sent. */
  readonly apiKey?: string | undefined;
  /** The login of the account (`login`), with `password`, when there is no `apiKey`. */
  readonly login?: string | undefined;
  /** The password of the account (`psw`), with `login`. */
  readonly password?: string | undefined;
  /** The address of the API; `https://smsc.ua` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret string in the handler address of the account (`?sha1=<secret>`), with which SMSC
   * signs the delivery statuses and `report` checks them: letters, digits, `-` and `_`.
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an SMSC connection, `SMS_SMSC_*`, read only when a connection uses it
 * (`.configure(SMS_SMSC_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SMSC_CONFIG, { prefix: 'SMS_SMSC', onDemand: true })
export class SmsSmscConfig implements SmsSmscOptions {
  /** `SMS_SMSC_API_KEY`: an API key of the account; else the login and the password. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKey: string | undefined;
  /** `SMS_SMSC_LOGIN`: the login of the account, when there is no API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  login: string | undefined;
  /** `SMS_SMSC_PASSWORD`: the password of the account, when there is no API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  password: string | undefined;
  /** `SMS_SMSC_BASE_URL`: the address of the API; `https://smsc.ua` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSC_FROM`: the sender of the messages that give none, registered in the account; the account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SMSC_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSC_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSC_REPORT_SECRET`: the secret string of the handler address, which signs the statuses. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSC_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
