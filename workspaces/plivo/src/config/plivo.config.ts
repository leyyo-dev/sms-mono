import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsPlivoConfig`, its token in `.configure(...)`. */
export const SMS_PLIVO_CONFIG = FQN.of('SmsPlivoConfig');

/** The address of Plivo's API when the options give none. */
export const SMS_PLIVO_BASE_URL = 'https://api.plivo.com';

/**
 * The options of a Plivo connection: the Auth ID and Auth Token of the account (or of a
 * subaccount) for Basic authentication, and the optional fields of the Message API.
 */
export interface SmsPlivoOptions extends SmsOptions {
  /** The Auth ID of the account, the user of Basic authentication and a part of the URL. */
  readonly authId: string;
  /** The Auth Token of the account, the password of Basic authentication. */
  readonly authToken: string;
  /** `powerpack_uuid`: the Powerpack (a pool of senders) of the messages without a `from`. */
  readonly powerpackUuid?: string | undefined;
  /** `url`: the address Plivo sends the status of every message to. */
  readonly statusUrl?: string | undefined;
  /** `method`: how Plivo calls `statusUrl`, `GET` or `POST` (Plivo's default). */
  readonly statusMethod?: string | undefined;
  /** `log`: what Plivo keeps in its logs: `true` (its default), `false`, `content_only`, `number_only`. */
  readonly log?: string | undefined;
  /** `trackable`: the messages are trackable (a one-time password, a link); Plivo's default is `false`. */
  readonly trackable?: boolean | undefined;
  /** The address of the API; `https://api.plivo.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Plivo connection, `SMS_PLIVO_*`, read only when a connection uses it
 * (`.configure(SMS_PLIVO_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_PLIVO_CONFIG, { prefix: 'SMS_PLIVO', onDemand: true })
export class SmsPlivoConfig implements SmsPlivoOptions {
  /** `SMS_PLIVO_AUTH_ID`: the Auth ID of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  authId!: string;
  /** `SMS_PLIVO_AUTH_TOKEN`: the Auth Token of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  authToken!: string;
  /** `SMS_PLIVO_POWERPACK_UUID`: the Powerpack of the messages without a `from`. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  powerpackUuid: string | undefined;
  /** `SMS_PLIVO_STATUS_URL`: the address of the status callbacks. */
  @Field('leyyo.core.PlainText | undefined')
  statusUrl: string | undefined;
  /** `SMS_PLIVO_STATUS_METHOD`: `GET` or `POST` for the status callbacks. */
  @Field('leyyo.core.PlainText | undefined')
  statusMethod: string | undefined;
  /** `SMS_PLIVO_LOG`: what Plivo logs: `true`, `false`, `content_only`, `number_only`. */
  @Field('leyyo.core.PlainText | undefined')
  log: string | undefined;
  /** `SMS_PLIVO_TRACKABLE`: whether the messages are trackable. */
  @Field('boolean | undefined')
  trackable: boolean | undefined;
  /** `SMS_PLIVO_BASE_URL`: the address of the API; `https://api.plivo.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_PLIVO_FROM`: the sender of the messages that give none (a Plivo number, a sender id). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_PLIVO_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_PLIVO_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_PLIVO_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
