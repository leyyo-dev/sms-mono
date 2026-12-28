import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsGatewayapiConfig`, its token in `.configure(...)`. */
export const SMS_GATEWAYAPI_CONFIG = FQN.of('SmsGatewayapiConfig');

/**
 * The platform of a GatewayAPI account: `global` (`gatewayapi.com`) or `eu` (`gatewayapi.eu`,
 * data kept in the EU). An API token works only on the platform it was made on.
 */
export type SmsGatewayapiRegion = 'global' | 'eu';

/** The addresses of the Mobile Messaging API per platform. */
export const SMS_GATEWAYAPI_BASE_URLS: Readonly<Record<SmsGatewayapiRegion, string>> = {
  global: 'https://messaging.gatewayapi.com',
  eu: 'https://messaging.gatewayapi.eu',
};

/** The address of the API when the options give neither a region nor an address: the global one. */
export const SMS_GATEWAYAPI_BASE_URL = SMS_GATEWAYAPI_BASE_URLS.global;

/**
 * The options of a GatewayAPI connection: an API token of the account, sent as
 * `Authorization: Token <token>` with every send, and the platform it belongs to.
 */
export interface SmsGatewayapiOptions extends SmsOptions {
  /** An API token of the account (Dashboard, API, API keys), of the platform of `region`. */
  readonly token: string;
  /** The platform of the account: `global` (`messaging.gatewayapi.com`) or `eu`; `global` when missing. */
  readonly region?: SmsGatewayapiRegion | undefined;
  /** The address of the API; the region's when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret key of the webhook (set on the webhook in the dashboard), with which `report`
   * checks the HMAC-SHA256 signature of the status events.
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a GatewayAPI connection, `SMS_GATEWAYAPI_*`, read only when a connection uses it
 * (`.configure(SMS_GATEWAYAPI_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_GATEWAYAPI_CONFIG, { prefix: 'SMS_GATEWAYAPI', onDemand: true })
export class SmsGatewayapiConfig implements SmsGatewayapiOptions {
  /** `SMS_GATEWAYAPI_TOKEN`: an API token of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  token!: string;
  /** `SMS_GATEWAYAPI_REGION`: `global` or `eu`; `global` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  region: SmsGatewayapiRegion | undefined;
  /** `SMS_GATEWAYAPI_BASE_URL`: the address of the API; the region's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_GATEWAYAPI_REPORT_SECRET`: the secret key of the webhook, which signs the events. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_GATEWAYAPI_FROM`: the sender of the messages that give none (GatewayAPI needs one). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_GATEWAYAPI_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_GATEWAYAPI_EAGER`: the connection opens at start; off when missing (it opens on its
   * first send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_GATEWAYAPI_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
