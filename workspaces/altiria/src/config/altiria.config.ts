import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsAltiriaConfig`, its token in `.configure(...)`. */
export const SMS_ALTIRIA_CONFIG = FQN.of('SmsAltiriaConfig');

/** The address of Altiria's API when the options give none. */
export const SMS_ALTIRIA_BASE_URL = 'https://api.altiria.com';

/**
 * The options of an Altiria connection: the API key of the account (`X-Api-Key`), or its username
 * and API password (Basic). A sender is required, here or in every message.
 */
export interface SmsAltiriaOptions extends SmsOptions {
  /** The API key of the account ("Mi perfil"), sent as the header `X-Api-Key`. */
  readonly apiKey?: string | undefined;
  /** The username of the account, the user of Basic authentication; instead of `apiKey`. */
  readonly username?: string | undefined;
  /** The API password of the account (menu "APIs"), which is not the password of its web login. */
  readonly apiPassword?: string | undefined;
  /**
   * The address of the delivery reports, with `?secret=<reportSecret>` in it; the driver adds the
   * fields it reads (`notificationUrl`). Altiria reads a `%` in it as one of its own escapes, so
   * it holds none. No report per message when missing.
   */
  readonly callbackUrl?: string | undefined;
  /** The address of the API; `https://api.altiria.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address Altiria calls with the delivery reports: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an Altiria connection, `SMS_ALTIRIA_*`, read only when a connection uses it
 * (`.configure(SMS_ALTIRIA_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_ALTIRIA_CONFIG, { prefix: 'SMS_ALTIRIA', onDemand: true })
export class SmsAltiriaConfig implements SmsAltiriaOptions {
  /** `SMS_ALTIRIA_API_KEY`: the API key of the account; instead of the username and API password. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKey: string | undefined;
  /** `SMS_ALTIRIA_USERNAME`: the username of the account; instead of the API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  username: string | undefined;
  /** `SMS_ALTIRIA_API_PASSWORD`: the API password of the account. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiPassword: string | undefined;
  /** `SMS_ALTIRIA_CALLBACK_URL`: the address of the delivery reports, with its `?secret=`. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_ALTIRIA_BASE_URL`: the address of the API; `https://api.altiria.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_ALTIRIA_FROM`: the sender of the messages that give none; Altiria needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_ALTIRIA_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_ALTIRIA_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_ALTIRIA_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_ALTIRIA_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
