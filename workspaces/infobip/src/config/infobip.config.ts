import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsInfobipConfig`, its token in `.configure(...)`. */
export const SMS_INFOBIP_CONFIG = FQN.of('SmsInfobipConfig');

/**
 * The options of an Infobip connection: the account's own base URL, and an API key (`App <key>`)
 * or the username and password of a user (Basic).
 */
export interface SmsInfobipOptions extends SmsOptions {
  /** The base URL of the account (`https://xxxxx.api.infobip.com`), shown in the web interface. */
  readonly baseUrl: string;
  /**
   * An API key of the account, sent as `Authorization: App <key>`; instead of `username` and
   * `password`.
   */
  readonly apiKey?: string | undefined;
  /** The username of an Infobip user, the user of Basic authentication; instead of `apiKey`. */
  readonly username?: string | undefined;
  /** The password of the user. */
  readonly password?: string | undefined;
  /**
   * Trade the username and password for an OAuth 2.0 token (`POST /auth/1/oauth2/token`, both in
   * the form body) and send the token as `Bearer` until it expires, so the password leaves the
   * service once per token instead of with every request; Basic when off or missing.
   */
  readonly shouldUseToken?: boolean | undefined;
  /** `webhooks.delivery.url`: where Infobip posts the delivery reports; the subscription's when missing. */
  readonly notifyUrl?: string | undefined;
  /** `options.platform.entityId`: the entity of the messages (CPaaS X). */
  readonly entityId?: string | undefined;
  /** `options.platform.applicationId`: the application of the messages (CPaaS X). */
  readonly applicationId?: string | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an Infobip connection, `SMS_INFOBIP_*`, read only when a connection uses it
 * (`.configure(SMS_INFOBIP_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_INFOBIP_CONFIG, { prefix: 'SMS_INFOBIP', onDemand: true })
export class SmsInfobipConfig implements SmsInfobipOptions {
  /** `SMS_INFOBIP_BASE_URL`: the base URL of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  baseUrl!: string;
  /** `SMS_INFOBIP_API_KEY`: an API key of the account; instead of the username and password. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKey: string | undefined;
  /** `SMS_INFOBIP_USERNAME`: the username of the Infobip user; instead of the API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  username: string | undefined;
  /** `SMS_INFOBIP_PASSWORD`: the password of the user. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  password: string | undefined;
  /** `SMS_INFOBIP_SHOULD_USE_TOKEN`: trade the user for an OAuth token; Basic when missing. */
  @Field('boolean | undefined')
  @Sealed()
  shouldUseToken: boolean | undefined;
  /** `SMS_INFOBIP_NOTIFY_URL`: where Infobip posts the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  notifyUrl: string | undefined;
  /** `SMS_INFOBIP_ENTITY_ID`: the entity of the messages. */
  @Field('leyyo.core.PlainText | undefined')
  entityId: string | undefined;
  /** `SMS_INFOBIP_APPLICATION_ID`: the application of the messages. */
  @Field('leyyo.core.PlainText | undefined')
  applicationId: string | undefined;
  /** `SMS_INFOBIP_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_INFOBIP_FROM`: the sender of the messages that give none (a sender id, a number). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_INFOBIP_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_INFOBIP_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_INFOBIP_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
