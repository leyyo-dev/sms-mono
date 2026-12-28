import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsTelnyxConfig`, its token in `.configure(...)`. */
export const SMS_TELNYX_CONFIG = FQN.of('SmsTelnyxConfig');

/** The address of Telnyx's API when the options give none. */
export const SMS_TELNYX_BASE_URL = 'https://api.telnyx.com';

/**
 * `encoding` of a message: `auto` lets Telnyx pick the smallest (smart encoding), `gsm7` refuses a
 * text GSM-7 cannot hold (400) instead of dropping characters, `ucs2` always sends UTF-16.
 */
export type SmsTelnyxEncoding = 'auto' | 'gsm7' | 'ucs2';

/**
 * The options of a Telnyx connection: the API key (a Bearer token), the messaging profile and
 * the optional fields of the Messaging API.
 */
export interface SmsTelnyxOptions extends SmsOptions {
  /** The API key (V2) of the account, sent as a Bearer token. */
  readonly apiKey: string;
  /**
   * `messaging_profile_id`: the messaging profile; needed to send from its number pool (without a
   * `from`) or from an alphanumeric sender id.
   */
  readonly messagingProfileId?: string | undefined;
  /** The secret of the messaging profile, sent as `X-Profile-Secret` when the profile asks for one. */
  readonly profileSecret?: string | undefined;
  /** `webhook_url`: the address Telnyx sends the events of every message to. */
  readonly webhookUrl?: string | undefined;
  /** `webhook_failover_url`: the address used when `webhookUrl` fails. */
  readonly webhookFailoverUrl?: string | undefined;
  /** `use_profile_webhooks`: whether the profile's webhooks are called too; Telnyx's default is `true`. */
  readonly useProfileWebhooks?: boolean | undefined;
  /** `auto_detect`: Telnyx refuses a text over 765 GSM-7 (670 other) characters; default `false`. */
  readonly autoDetect?: boolean | undefined;
  /**
   * `encoding`: how Telnyx encodes every text; it wins over the profile's smart encoding. Telnyx's
   * own choice (the profile's) when missing.
   */
  readonly encoding?: SmsTelnyxEncoding | undefined;
  /** The address of the API; `https://api.telnyx.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
  /**
   * The public key of the account (Mission Control, Keys & Credentials), base64: it checks the
   * ed25519 signature of the webhooks, the delivery reports of `report`.
   */
  readonly publicKey?: string | undefined;
}

/**
 * The config of a Telnyx connection, `SMS_TELNYX_*`, read only when a connection uses it
 * (`.configure(SMS_TELNYX_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_TELNYX_CONFIG, { prefix: 'SMS_TELNYX', onDemand: true })
export class SmsTelnyxConfig implements SmsTelnyxOptions {
  /** `SMS_TELNYX_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_TELNYX_MESSAGING_PROFILE_ID`: the messaging profile. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  messagingProfileId: string | undefined;
  /** `SMS_TELNYX_PROFILE_SECRET`: the secret of the messaging profile. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  profileSecret: string | undefined;
  /** `SMS_TELNYX_WEBHOOK_URL`: the address of the message events. */
  @Field('leyyo.core.PlainText | undefined')
  webhookUrl: string | undefined;
  /** `SMS_TELNYX_WEBHOOK_FAILOVER_URL`: the address of the events when the first one fails. */
  @Field('leyyo.core.PlainText | undefined')
  webhookFailoverUrl: string | undefined;
  /** `SMS_TELNYX_USE_PROFILE_WEBHOOKS`: whether the profile's webhooks are called too. */
  @Field('boolean | undefined')
  useProfileWebhooks: boolean | undefined;
  /** `SMS_TELNYX_AUTO_DETECT`: whether Telnyx refuses a text over its recommended size. */
  @Field('boolean | undefined')
  autoDetect: boolean | undefined;
  /** `SMS_TELNYX_ENCODING`: `auto`, `gsm7` or `ucs2`; the profile's choice when missing. */
  @Field("'auto' | 'gsm7' | 'ucs2' | undefined")
  encoding: SmsTelnyxEncoding | undefined;
  /** `SMS_TELNYX_BASE_URL`: the address of the API; `https://api.telnyx.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_TELNYX_PUBLIC_KEY`: the public key that checks the signatures of the webhooks. */
  @Field('leyyo.core.PlainText | undefined')
  publicKey: string | undefined;
  /** `SMS_TELNYX_FROM`: the sender of the messages that give none (a Telnyx number, a sender id). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_TELNYX_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_TELNYX_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_TELNYX_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
