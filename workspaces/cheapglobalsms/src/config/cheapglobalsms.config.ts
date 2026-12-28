import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsCheapglobalsmsConfig`, its token in `.configure(...)`. */
export const SMS_CHEAPGLOBALSMS_CONFIG = FQN.of('SmsCheapglobalsmsConfig');

/** The address of CheapGlobalSMS's API when the options give none. */
export const SMS_CHEAPGLOBALSMS_BASE_URL = 'https://cheapglobalsms.com';

/**
 * The route of the messages (`route`): `optimal` (0, the standard one), `priority` (1, priority
 * delivery) or `best-pricing` (2).
 */
export type SmsCheapglobalsmsRoute = 'optimal' | 'priority' | 'best-pricing';

/**
 * The options of a CheapGlobalSMS connection: the name and the password of a sub-account, sent in
 * the body of every call. CheapGlobalSMS also takes the e-mail address and the password of the main
 * account in their place; a sub-account keeps those out of the application.
 */
export interface SmsCheapglobalsmsOptions extends SmsOptions {
  /** `sub_account`: the name of the sub-account (`001_velo`). */
  readonly subAccount: string;
  /** `sub_account_pass`: the password of the sub-account. */
  readonly password: string;
  /** `route`: the route of every message; CheapGlobalSMS's default (`optimal`) when missing. */
  readonly route?: SmsCheapglobalsmsRoute | undefined;
  /**
   * `callback_url`: the address CheapGlobalSMS posts the delivery reports of every message to, with
   * `?secret=<reportSecret>` in it; the driver appends an id of the message. No reports when
   * missing.
   */
  readonly callbackUrl?: string | undefined;
  /**
   * The secret of the callback address: the query parameter `secret` of that address, checked by
   * `report` (CheapGlobalSMS signs no delivery report).
   */
  readonly reportSecret?: string | undefined;
  /** The address of the API; `https://cheapglobalsms.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a CheapGlobalSMS connection, `SMS_CHEAPGLOBALSMS_*`, read only when a connection uses it
 * (`.configure(SMS_CHEAPGLOBALSMS_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_CHEAPGLOBALSMS_CONFIG, { prefix: 'SMS_CHEAPGLOBALSMS', onDemand: true })
export class SmsCheapglobalsmsConfig implements SmsCheapglobalsmsOptions {
  /** `SMS_CHEAPGLOBALSMS_SUB_ACCOUNT`: the name of the sub-account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  subAccount!: string;
  /** `SMS_CHEAPGLOBALSMS_PASSWORD`: the password of the sub-account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_CHEAPGLOBALSMS_ROUTE`: `optimal`, `priority` or `best-pricing`; CheapGlobalSMS's default when missing. */
  @Field("'optimal' | 'priority' | 'best-pricing' | undefined")
  route: SmsCheapglobalsmsRoute | undefined;
  /** `SMS_CHEAPGLOBALSMS_CALLBACK_URL`: where the delivery reports are posted, with `?secret=`. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_CHEAPGLOBALSMS_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_CHEAPGLOBALSMS_BASE_URL`: the address of the API; `https://cheapglobalsms.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_CHEAPGLOBALSMS_FROM`: the sender of the messages that give none; the sub-account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_CHEAPGLOBALSMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_CHEAPGLOBALSMS_EAGER`: the connection opens at start; off when missing (it opens on its
   * first send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_CHEAPGLOBALSMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
