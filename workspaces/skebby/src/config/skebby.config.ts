import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSkebbyConfig`, its token in `.configure(...)`. */
export const SMS_SKEBBY_CONFIG = FQN.of('SmsSkebbyConfig');

/** The address of Skebby's REST API when the options give none. */
export const SMS_SKEBBY_BASE_URL = 'https://api.skebby.it/API/v1.0/REST';

/**
 * The quality of a Skebby message (`message_type`): `GP` Classic+ (high quality, the only one
 * with a sender of the caller's), `TI` Classic (medium), `SI` Basic (low, one part of 160
 * characters).
 */
export type SmsSkebbyMessageType = 'GP' | 'TI' | 'SI';

/**
 * The options of a Skebby connection: the user key and its access token (from `GET /token`, they
 * never expire), or the registration e-mail and the API password, with which the driver takes
 * them once on its first call.
 */
export interface SmsSkebbyOptions extends SmsOptions {
  /** The user key of the account, the first half of the answer of `GET /token`. */
  readonly userKey?: string | undefined;
  /** The access token of the account, the second half of the answer of `GET /token`. */
  readonly accessToken?: string | undefined;
  /** The registration e-mail of the account, to take the user key and the token. */
  readonly username?: string | undefined;
  /** The API password of the account, set in its settings page. */
  readonly password?: string | undefined;
  /** The quality of the messages (`message_type`); `GP` when missing. */
  readonly messageType?: SmsSkebbyMessageType | undefined;
  /** The address of the API; `https://api.skebby.it/API/v1.0/REST` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address Skebby sends the delivery reports to: the query parameter `secret`
   * of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Skebby connection, `SMS_SKEBBY_*`, read only when a connection uses it
 * (`.configure(SMS_SKEBBY_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SKEBBY_CONFIG, { prefix: 'SMS_SKEBBY', onDemand: true })
export class SmsSkebbyConfig implements SmsSkebbyOptions {
  /** `SMS_SKEBBY_USER_KEY`: the user key of the account. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  userKey: string | undefined;
  /** `SMS_SKEBBY_ACCESS_TOKEN`: the access token of the account. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  accessToken: string | undefined;
  /** `SMS_SKEBBY_USERNAME`: the registration e-mail, when the token is taken by the driver. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  username: string | undefined;
  /** `SMS_SKEBBY_PASSWORD`: the API password, when the token is taken by the driver. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  password: string | undefined;
  /** `SMS_SKEBBY_MESSAGE_TYPE`: the quality of the messages, `GP`, `TI` or `SI`; `GP` when missing. */
  @Field("'GP' | 'TI' | 'SI' | undefined")
  messageType: SmsSkebbyMessageType | undefined;
  /** `SMS_SKEBBY_BASE_URL`: the address of the API; `https://api.skebby.it/API/v1.0/REST` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SKEBBY_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SKEBBY_FROM`: the sender of the messages that give none (an approved alias, a number). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SKEBBY_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SKEBBY_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SKEBBY_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
