import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsOvhConfig`, its token in `.configure(...)`. */
export const SMS_OVH_CONFIG = FQN.of('SmsOvhConfig');

/** The region of the OVHcloud API an account belongs to: Europe, Canada or the United States. */
export type SmsOvhRegion = 'eu' | 'ca' | 'us';

/** `priority` of a job: how OVHcloud orders it among the account's sends. */
export type SmsOvhPriority = 'high' | 'medium' | 'low' | 'veryLow';

/** The address of the OVHcloud API of every region (the endpoints of OVHcloud's own wrappers). */
export const SMS_OVH_BASE_URLS: Readonly<Record<SmsOvhRegion, string>> = {
  eu: 'https://eu.api.ovh.com/1.0',
  ca: 'https://ca.api.ovh.com/1.0',
  us: 'https://api.us.ovhcloud.com/1.0',
};

/** The address of the OVHcloud API when the options give neither a region nor a base URL. */
export const SMS_OVH_BASE_URL = SMS_OVH_BASE_URLS.eu;

/**
 * The options of an OVHcloud connection: the application key and secret and the consumer key of a
 * token made on OVHcloud's token page, and the SMS account (`serviceName`) the messages go from.
 * Every request is signed with them (`X-Ovh-Signature`).
 */
export interface SmsOvhOptions extends SmsOptions {
  /** The application key (`X-Ovh-Application`). */
  readonly applicationKey: string;
  /** The application secret: signs every request, never sent. */
  readonly applicationSecret: string;
  /** The consumer key (`X-Ovh-Consumer`): the rights given to the application. */
  readonly consumerKey: string;
  /** The SMS account, `sms-xx11111-1`: the `{serviceName}` of the path. */
  readonly serviceName: string;
  /**
   * An SMS user of the account: the jobs go through `/sms/{serviceName}/users/{login}/jobs`, so
   * the user's quota and callback URL apply; the account itself when missing.
   */
  readonly login?: string | undefined;
  /** The region of the API: `eu` (default), `ca` or `us`; `baseUrl` wins over it. */
  readonly region?: SmsOvhRegion | undefined;
  /** The address of the API (a proxy, a test); the region's when missing. */
  readonly baseUrl?: string | undefined;
  /**
   * The messages are commercial: OVHcloud adds its STOP clause (11 characters of the first part);
   * off when missing, so `noStopClause: true` goes with every job.
   */
  readonly isCommercial?: boolean | undefined;
  /**
   * `senderForResponse`: a message without a sender goes from OVHcloud's short number, which the
   * recipient can answer (France only); off when missing.
   */
  readonly canReply?: boolean | undefined;
  /** `priority` of the jobs; OVHcloud's default when missing. */
  readonly priority?: SmsOvhPriority | undefined;
  /**
   * The secret of the callback URL OVHcloud calls with the delivery reports: the query parameter
   * `secret` of that address, checked by `report` (OVHcloud signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an OVHcloud connection, `SMS_OVH_*`, read only when a connection uses it
 * (`.configure(SMS_OVH_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_OVH_CONFIG, { prefix: 'SMS_OVH', onDemand: true })
export class SmsOvhConfig implements SmsOvhOptions {
  /** `SMS_OVH_APPLICATION_KEY`: the application key. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  applicationKey!: string;
  /** `SMS_OVH_APPLICATION_SECRET`: the application secret. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  applicationSecret!: string;
  /** `SMS_OVH_CONSUMER_KEY`: the consumer key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  consumerKey!: string;
  /** `SMS_OVH_SERVICE_NAME`: the SMS account, `sms-xx11111-1`. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  serviceName!: string;
  /** `SMS_OVH_LOGIN`: an SMS user of the account; the account itself when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  login: string | undefined;
  /** `SMS_OVH_REGION`: `eu`, `ca` or `us`; `eu` when missing. */
  @Field("'eu' | 'ca' | 'us' | undefined")
  @Sealed()
  region: SmsOvhRegion | undefined;
  /** `SMS_OVH_BASE_URL`: the address of the API; the region's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_OVH_IS_COMMERCIAL`: the messages are commercial and carry the STOP clause. */
  @Field('boolean | undefined')
  isCommercial: boolean | undefined;
  /** `SMS_OVH_CAN_REPLY`: a message without a sender goes from the short number allowing replies. */
  @Field('boolean | undefined')
  canReply: boolean | undefined;
  /** `SMS_OVH_PRIORITY`: `high`, `medium`, `low` or `veryLow`; OVHcloud's default when missing. */
  @Field("'high' | 'medium' | 'low' | 'veryLow' | undefined")
  priority: SmsOvhPriority | undefined;
  /** `SMS_OVH_FROM`: the sender of the messages that give none (a validated alphanumeric sender). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_OVH_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_OVH_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_OVH_REPORT_SECRET`: the secret of the callback URL of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_OVH_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
