import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsPrimotextoConfig`, its token in `.configure(...)`. */
export const SMS_PRIMOTEXTO_CONFIG = FQN.of('SmsPrimotextoConfig');

/** The address of Primotexto's API when the options give none. */
export const SMS_PRIMOTEXTO_BASE_URL = 'https://api.primotexto.com';

/**
 * What the messages are: `notification` (transactional; Primotexto strictly forbids marketing
 * there) or `marketing` (Primotexto adds `STOP 36XXX` for French numbers when a sender is set).
 */
export type SmsPrimotextoMessageType = 'notification' | 'marketing';

/** The options of a Primotexto connection: the API key of the account and the pool of its messages. */
export interface SmsPrimotextoOptions extends SmsOptions {
  /** The API key of the account, sent as the header `X-Primotexto-ApiKey`. */
  readonly apiKey: string;
  /** What the messages are: `notification` when missing, or `marketing`. */
  readonly messageType?: SmsPrimotextoMessageType | undefined;
  /** `campaignName`: the pool the messages are grouped in, for its statistics. */
  readonly campaignName?: string | undefined;
  /** `category`: the tag of the pool, the search key of its statistics and blacklists. */
  readonly category?: string | undefined;
  /**
   * Whether a text with characters outside GSM-7 (`ê`, `ç`, an emoji) is sent although Primotexto
   * replaces them by the nearest one or by `?`; off when missing: such a text is refused.
   */
  readonly shouldReplaceChars?: boolean | undefined;
  /** The address of the API; `https://api.primotexto.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address Primotexto posts the events to: the query parameter `secret` of the
   * webhook's address, checked by `report` (Primotexto signs no webhook).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Primotexto connection, `SMS_PRIMOTEXTO_*`, read only when a connection uses it
 * (`.configure(SMS_PRIMOTEXTO_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_PRIMOTEXTO_CONFIG, { prefix: 'SMS_PRIMOTEXTO', onDemand: true })
export class SmsPrimotextoConfig implements SmsPrimotextoOptions {
  /** `SMS_PRIMOTEXTO_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_PRIMOTEXTO_MESSAGE_TYPE`: `notification` (when missing) or `marketing`. */
  @Field("'notification' | 'marketing' | undefined")
  messageType: SmsPrimotextoMessageType | undefined;
  /** `SMS_PRIMOTEXTO_CAMPAIGN_NAME`: the pool the messages are grouped in. */
  @Field('leyyo.core.PlainText | undefined')
  campaignName: string | undefined;
  /** `SMS_PRIMOTEXTO_CATEGORY`: the tag of the pool. */
  @Field('leyyo.core.PlainText | undefined')
  category: string | undefined;
  /**
   * `SMS_PRIMOTEXTO_SHOULD_REPLACE_CHARS`: a text with characters outside GSM-7 is sent and
   * Primotexto replaces them; refused when missing.
   */
  @Field('boolean | undefined')
  shouldReplaceChars: boolean | undefined;
  /** `SMS_PRIMOTEXTO_BASE_URL`: the address of the API; `https://api.primotexto.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_PRIMOTEXTO_FROM`: the sender of the messages that give none (3 to 11 letters and digits); a short code of Primotexto when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_PRIMOTEXTO_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_PRIMOTEXTO_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_PRIMOTEXTO_REPORT_SECRET`: the secret of the address of the webhook. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_PRIMOTEXTO_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
