import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsBirdConfig`, its token in `.configure(...)`. */
export const SMS_BIRD_CONFIG = FQN.of('SmsBirdConfig');

/**
 * A region of the Bird platform: two letters and a digit (`us1`, `eu1`, the two that are live).
 * An organization is pinned to one, and its keys name it (`bk_us1_...`).
 */
export type SmsBirdRegion = string;

/** Why a message is sent (`category`), which Bird asks of every free-text send. */
export type SmsBirdCategory = 'transactional' | 'marketing' | 'authentication' | 'service';

/**
 * The options of a Bird connection: an API key of the workspace, sent as `Authorization: Bearer`
 * with every send, and what Bird asks of a free-text send (its category, or a messaging profile
 * that gives one).
 */
export interface SmsBirdOptions extends SmsOptions {
  /** A workspace API key (`bk_{region}_...`) that may send SMS. */
  readonly apiKey: string;
  /** The region of the organization; the one the key names (`bk_eu1_...` is `eu1`) when missing. */
  readonly region?: SmsBirdRegion | undefined;
  /**
   * `category` of a free-text send: `transactional`, `marketing`, `authentication` or `service`.
   * Bird refuses a text without one unless the messaging profile gives a default; a template send
   * never carries it.
   */
  readonly category?: SmsBirdCategory | undefined;
  /** `messaging_profile_id`: the messaging profile that gives the sender and the defaults. */
  readonly messagingProfileId?: string | undefined;
  /**
   * `options.callback_url`: an HTTPS address that gets the events of every message instead of the
   * webhook endpoints of the workspace; the profile's, else the endpoints, when missing.
   */
  readonly callbackUrl?: string | undefined;
  /**
   * The signing secret of the webhook endpoint (`whsec_...`, shown once when the endpoint is
   * created), with which `report` checks the events posted to it.
   */
  readonly webhookSecret?: string | undefined;
  /**
   * The callback signing secret of the workspace (`whsec_...`, shown once when it is rotated),
   * with which `report` checks the events posted to a callback URL.
   */
  readonly callbackSecret?: string | undefined;
  /** The address of the API; the region's when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Bird connection, `SMS_BIRD_*`, read only when a connection uses it
 * (`.configure(SMS_BIRD_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_BIRD_CONFIG, { prefix: 'SMS_BIRD', onDemand: true })
export class SmsBirdConfig implements SmsBirdOptions {
  /** `SMS_BIRD_API_KEY`: a workspace API key (`bk_{region}_...`). */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_BIRD_REGION`: `us1` or `eu1`; the one the key names when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  region: SmsBirdRegion | undefined;
  /** `SMS_BIRD_CATEGORY`: `transactional`, `marketing`, `authentication` or `service`. */
  @Field('leyyo.core.PlainText | undefined')
  category: SmsBirdCategory | undefined;
  /** `SMS_BIRD_MESSAGING_PROFILE_ID`: the messaging profile of the sends. */
  @Field('leyyo.core.PlainText | undefined')
  messagingProfileId: string | undefined;
  /** `SMS_BIRD_CALLBACK_URL`: the address that gets the events of the messages. */
  @Field('leyyo.core.PlainText | undefined')
  callbackUrl: string | undefined;
  /** `SMS_BIRD_WEBHOOK_SECRET`: the signing secret of the webhook endpoint. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  webhookSecret: string | undefined;
  /** `SMS_BIRD_CALLBACK_SECRET`: the callback signing secret of the workspace. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  callbackSecret: string | undefined;
  /** `SMS_BIRD_BASE_URL`: the address of the API; the region's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_BIRD_FROM`: the sender of the messages that give none (a number, a short code, a sender id). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /**
   * `SMS_BIRD_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no
   * limit.
   */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_BIRD_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_BIRD_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
