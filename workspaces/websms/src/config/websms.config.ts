import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsWebsmsConfig`, its token in `.configure(...)`. */
export const SMS_WEBSMS_CONFIG = FQN.of('SmsWebsmsConfig');

/**
 * The address of the websms REST API when the options give none. Accounts on the LINK Mobility
 * platform use `https://api.linkmobility.eu` instead.
 */
export const SMS_WEBSMS_BASE_URL = 'https://api.websms.com';

/** `contentCategory`: how websms files the messages for its blacklists. */
export type SmsWebsmsContentCategory = 'informational' | 'advertisement';

/**
 * The options of a websms connection: an access token of the account (`Bearer`), or the username
 * and password of a user (Basic).
 */
export interface SmsWebsmsOptions extends SmsOptions {
  /**
   * An access token created in the web interface, sent as `Authorization: Bearer <token>`;
   * instead of `username` and `password`.
   */
  readonly accessToken?: string | undefined;
  /** The username of a websms user, the user of Basic authentication; instead of `accessToken`. */
  readonly username?: string | undefined;
  /** The password of the user. */
  readonly password?: string | undefined;
  /**
   * The address of the API; `https://api.websms.com` when missing (`https://api.linkmobility.eu`
   * for an account on that platform, a proxy, a test).
   */
  readonly baseUrl?: string | undefined;
  /**
   * `contentCategory`: `informational` or `advertisement`, used by websms's blacklists; the
   * account's default when missing.
   */
  readonly contentCategory?: SmsWebsmsContentCategory | undefined;
  /**
   * `notificationCallbackUrl`: where websms posts the delivery reports of the messages; the
   * account's own address when missing.
   */
  readonly notifyUrl?: string | undefined;
  /** `test`: websms only simulates the sending, no SMS goes out; off when missing. */
  readonly isTest?: boolean | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a websms connection, `SMS_WEBSMS_*`, read only when a connection uses it
 * (`.configure(SMS_WEBSMS_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_WEBSMS_CONFIG, { prefix: 'SMS_WEBSMS', onDemand: true })
export class SmsWebsmsConfig implements SmsWebsmsOptions {
  /** `SMS_WEBSMS_ACCESS_TOKEN`: an access token of the account; instead of the username and password. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  accessToken: string | undefined;
  /** `SMS_WEBSMS_USERNAME`: the username of the websms user; instead of the access token. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  username: string | undefined;
  /** `SMS_WEBSMS_PASSWORD`: the password of the user. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  password: string | undefined;
  /** `SMS_WEBSMS_BASE_URL`: the address of the API; `https://api.websms.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_WEBSMS_CONTENT_CATEGORY`: `informational` or `advertisement`; the account's default when missing. */
  @Field("'informational' | 'advertisement' | undefined")
  contentCategory: SmsWebsmsContentCategory | undefined;
  /** `SMS_WEBSMS_NOTIFY_URL`: where websms posts the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  notifyUrl: string | undefined;
  /** `SMS_WEBSMS_IS_TEST`: websms only simulates the sending; off when missing. */
  @Field('boolean | undefined')
  isTest: boolean | undefined;
  /** `SMS_WEBSMS_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_WEBSMS_FROM`: the sender of the messages that give none (a sender id, a number); the account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_WEBSMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_WEBSMS_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_WEBSMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
