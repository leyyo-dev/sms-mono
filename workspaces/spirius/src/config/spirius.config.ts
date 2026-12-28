import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSpiriusConfig`, its token in `.configure(...)`. */
export const SMS_SPIRIUS_CONFIG = FQN.of('SmsSpiriusConfig');

/**
 * The address of the Spirius SMS API when the options give none: the balanced one, DNS load
 * balancing between the Karlskrona (`https://rest1.spirius.com/v1`) and Stockholm
 * (`https://rest2.spirius.com/v1`) sites.
 */
export const SMS_SPIRIUS_BASE_URL = 'https://rest.spirius.com/v1';

/** The options of a Spirius connection: the username and password of the API (Basic). */
export interface SmsSpiriusOptions extends SmsOptions {
  /** The username of the API account, the user of Basic authentication. */
  readonly username?: string | undefined;
  /** The password of the API account. */
  readonly password?: string | undefined;
  /**
   * The address of the API; `https://rest.spirius.com/v1` when missing (one of the sites, a
   * proxy, a test).
   */
  readonly baseUrl?: string | undefined;
  /**
   * `dlrCallbackUrl`: where Spirius posts the delivery reports of the messages (it also sets
   * `deliveryReport`); the webhook address of the account when missing.
   */
  readonly notifyUrl?: string | undefined;
  /** `dryRun`: Spirius checks and counts the message but neither sends nor bills it; off when missing. */
  readonly isDryRun?: boolean | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Spirius connection, `SMS_SPIRIUS_*`, read only when a connection uses it
 * (`.configure(SMS_SPIRIUS_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SPIRIUS_CONFIG, { prefix: 'SMS_SPIRIUS', onDemand: true })
export class SmsSpiriusConfig implements SmsSpiriusOptions {
  /** `SMS_SPIRIUS_USERNAME`: the username of the API account. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  username: string | undefined;
  /** `SMS_SPIRIUS_PASSWORD`: the password of the API account. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  password: string | undefined;
  /** `SMS_SPIRIUS_BASE_URL`: the address of the API; `https://rest.spirius.com/v1` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SPIRIUS_NOTIFY_URL`: where Spirius posts the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  notifyUrl: string | undefined;
  /** `SMS_SPIRIUS_IS_DRY_RUN`: Spirius neither sends nor bills the messages; off when missing. */
  @Field('boolean | undefined')
  isDryRun: boolean | undefined;
  /** `SMS_SPIRIUS_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SPIRIUS_FROM`: the sender of the messages that give none (a sender id, a number); the account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SPIRIUS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SPIRIUS_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SPIRIUS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
