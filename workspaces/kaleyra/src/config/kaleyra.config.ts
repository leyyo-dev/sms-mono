import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsKaleyraConfig`, its token in `.configure(...)`. */
export const SMS_KALEYRA_CONFIG = FQN.of('SmsKaleyraConfig');

/** A pod (region) of Kaleyra.io, where the account lives: Singapore, India or Europe. */
export type SmsKaleyraRegion = 'sg' | 'in' | 'eu';

/** The addresses of Kaleyra.io's API per pod. */
export const SMS_KALEYRA_BASE_URLS: Readonly<Record<SmsKaleyraRegion, string>> = {
  sg: 'https://api.kaleyra.io',
  in: 'https://api.in.kaleyra.io',
  eu: 'https://api.eu.kaleyra.io',
};

/** The address of the API when the options give neither a region nor an address: the SG pod. */
export const SMS_KALEYRA_BASE_URL = SMS_KALEYRA_BASE_URLS.sg;

/**
 * The options of a Kaleyra connection: the SID of the account (in the path of every call) and
 * one of its API keys (the `api-key` header).
 */
export interface SmsKaleyraOptions extends SmsOptions {
  /** The SID of the account (Kaleyra.io, Developers, API keys), the `{SID}` of every path. */
  readonly sid: string;
  /** An API key of the account, sent in the `api-key` header. */
  readonly apiKey: string;
  /** The pod of the account: `sg` (`api.kaleyra.io`), `in` or `eu`; `sg` when missing. */
  readonly region?: SmsKaleyraRegion | undefined;
  /** The address of the API; the region's when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
  /**
   * `type`: the route of the messages, `OTP`, `TXN`, `TXND` or `MKT` in India, `OTP` or
   * `DEFAULT` elsewhere; the account's when missing. `OTP` takes one recipient per message,
   * `TXN` 100, `MKT` 5,000.
   */
  readonly messageType?: string | undefined;
  /**
   * `callback_profile_id`: the callback profile (Kaleyra.io, Settings, Callback Profiles) that
   * posts the delivery reports; none when missing.
   */
  readonly callbackProfileId?: string | undefined;
  /**
   * The secret of the address the callback profile calls: the query parameter `secret` of that
   * address, checked by `report` (Kaleyra signs no callback).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Kaleyra connection, `SMS_KALEYRA_*`, read only when a connection uses it
 * (`.configure(SMS_KALEYRA_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_KALEYRA_CONFIG, { prefix: 'SMS_KALEYRA', onDemand: true })
export class SmsKaleyraConfig implements SmsKaleyraOptions {
  /** `SMS_KALEYRA_SID`: the SID of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  sid!: string;
  /** `SMS_KALEYRA_API_KEY`: an API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_KALEYRA_REGION`: `sg`, `in` or `eu`; `sg` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  region: SmsKaleyraRegion | undefined;
  /** `SMS_KALEYRA_BASE_URL`: the address of the API; the region's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_KALEYRA_MESSAGE_TYPE`: the route of the messages (`type`); the account's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  messageType: string | undefined;
  /** `SMS_KALEYRA_CALLBACK_PROFILE_ID`: the callback profile of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  callbackProfileId: string | undefined;
  /** `SMS_KALEYRA_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_KALEYRA_FROM`: the sender id of the messages that give none (Kaleyra needs one). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_KALEYRA_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_KALEYRA_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_KALEYRA_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
