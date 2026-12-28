import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSinchConfig`, its token in `.configure(...)`. */
export const SMS_SINCH_CONFIG = FQN.of('SmsSinchConfig');

/** A region of Sinch's SMS API: the United States, Europe, Australia, Brazil or Canada. */
export type SmsSinchRegion = 'us' | 'eu' | 'au' | 'br' | 'ca';

/** The addresses of the SMS API per region, for a service plan and its API token. */
export const SMS_SINCH_BASE_URLS: Readonly<Record<SmsSinchRegion, string>> = {
  us: 'https://us.sms.api.sinch.com',
  eu: 'https://eu.sms.api.sinch.com',
  au: 'https://au.sms.api.sinch.com',
  br: 'https://br.sms.api.sinch.com',
  ca: 'https://ca.sms.api.sinch.com',
};

/** The address of the SMS API when the options give neither a region nor an address: the US one. */
export const SMS_SINCH_BASE_URL = SMS_SINCH_BASE_URLS.us;

/**
 * The addresses of the SMS API for OAuth 2.0 tokens of a project's access key: only the US and
 * Europe take them.
 */
export const SMS_SINCH_OAUTH_BASE_URLS: Readonly<Partial<Record<SmsSinchRegion, string>>> = {
  us: 'https://zt.us.sms.api.sinch.com',
  eu: 'https://zt.eu.sms.api.sinch.com',
};

/**
 * The API of Sinch a connection sends through: `sms`, the standalone SMS REST API (batches), or
 * `conversation`, the SMS channel of the Conversation API, where Sinch points new projects since
 * the SMS REST API went on end of sale (2026-04-15).
 */
export type SmsSinchApi = 'sms' | 'conversation';

/**
 * The addresses of the Conversation API per region: the United States, Europe and Brazil. An app
 * lives in one region, and its calls go to that one.
 */
export const SMS_SINCH_CONVERSATION_BASE_URLS: Readonly<Partial<Record<SmsSinchRegion, string>>> = {
  us: 'https://us.conversation.api.sinch.com',
  eu: 'https://eu.conversation.api.sinch.com',
  br: 'https://br.conversation.api.sinch.com',
};

/** Sinch's token endpoint, where an access key gets its OAuth 2.0 token. */
export const SMS_SINCH_TOKEN_URL = 'https://auth.sinch.com/oauth2/token';

/** How Sinch reports the delivery of a batch (`delivery_report`). */
export type SmsSinchDeliveryReport =
  'none' | 'summary' | 'full' | 'per_recipient' | 'per_recipient_final';

/**
 * The options of a Sinch connection: a service plan and its API token, or a project and the
 * key of one of its access keys (OAuth 2.0, US and Europe only); with `api: 'conversation'`, a
 * project, an access key and a Conversation API app (US, Europe and Brazil).
 */
export interface SmsSinchOptions extends SmsOptions {
  /**
   * The API the connection sends through: `sms` (the batches of the SMS REST API) when missing,
   * or `conversation` (the SMS channel of the Conversation API), which needs `appId`, `projectId`,
   * `keyId` and `keySecret`.
   */
  readonly api?: SmsSinchApi | undefined;
  /** The Conversation API app that sends (`app_id`), with an SMS channel; `conversation` only. */
  readonly appId?: string | undefined;
  /** The service plan, the account of the URL with an API token. */
  readonly servicePlanId?: string | undefined;
  /** The API token of the service plan, sent as `Authorization: Bearer`. */
  readonly apiToken?: string | undefined;
  /** The project of an access key, the account of the URL with OAuth 2.0. */
  readonly projectId?: string | undefined;
  /** The key id of the access key: the client of the client-credentials grant. */
  readonly keyId?: string | undefined;
  /** The key secret of the access key. */
  readonly keySecret?: string | undefined;
  /** The region of the account; `us` when missing. OAuth 2.0 takes `us` and `eu` only. */
  readonly region?: SmsSinchRegion | undefined;
  /** `delivery_report`: how Sinch reports the delivery; the service plan's (`none`) when missing. */
  readonly deliveryReport?: SmsSinchDeliveryReport | undefined;
  /** `callback_url`: where Sinch posts the delivery reports; the service plan's when missing. */
  readonly callbackUrl?: string | undefined;
  /** `max_number_of_message_parts`: Sinch drops a text that takes more parts. */
  readonly maxParts?: number | undefined;
  /** The address of the API; the region's when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
  /** The token endpoint of OAuth 2.0; `https://auth.sinch.com/oauth2/token` when missing. */
  readonly tokenUrl?: string | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
  /**
   * The `secret` of the Conversation API webhook (or `secret_for_overridden_callback_urls` of the
   * app, with `callbackUrl`), with which Sinch signs its callbacks (`x-sinch-webhook-signature`);
   * `report` checks the signature with it. `conversation` only.
   */
  readonly webhookSecret?: string | undefined;
}

/**
 * The config of a Sinch connection, `SMS_SINCH_*`, read only when a connection uses it
 * (`.configure(SMS_SINCH_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SINCH_CONFIG, { prefix: 'SMS_SINCH', onDemand: true })
export class SmsSinchConfig implements SmsSinchOptions {
  /** `SMS_SINCH_API`: `sms` or `conversation`; `sms` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  api: SmsSinchApi | undefined;
  /** `SMS_SINCH_APP_ID`: the Conversation API app that sends. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  appId: string | undefined;
  /** `SMS_SINCH_SERVICE_PLAN_ID`: the service plan of the API token. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  servicePlanId: string | undefined;
  /** `SMS_SINCH_API_TOKEN`: the API token of the service plan. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiToken: string | undefined;
  /** `SMS_SINCH_PROJECT_ID`: the project of the access key. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  projectId: string | undefined;
  /** `SMS_SINCH_KEY_ID`: the key id of the access key. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  keyId: string | undefined;
  /** `SMS_SINCH_KEY_SECRET`: the key secret of the access key. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  keySecret: string | undefined;
  /** `SMS_SINCH_REGION`: `us`, `eu`, `au`, `br` or `ca`; `us` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  region: SmsSinchRegion | undefined;
  /** `SMS_SINCH_DELIVERY_REPORT`: `none`, `summary`, `full`, `per_recipient`, `per_recipient_final`. */
  @Field('leyyo.core.PlainText | undefined')
  deliveryReport: SmsSinchDeliveryReport | undefined;
  /** `SMS_SINCH_CALLBACK_URL`: where Sinch posts the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_SINCH_MAX_PARTS`: the most parts a text may take. */
  @Field('leyyo.core.Integer | undefined')
  maxParts: number | undefined;
  /** `SMS_SINCH_BASE_URL`: the address of the API; the region's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SINCH_TOKEN_URL`: the token endpoint of OAuth 2.0; Sinch's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  tokenUrl: string | undefined;
  /** `SMS_SINCH_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SINCH_WEBHOOK_SECRET`: the secret of the Conversation API webhook, which signs the callbacks. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  webhookSecret: string | undefined;
  /** `SMS_SINCH_FROM`: the sender of the messages that give none (a number of the plan, a sender id). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SINCH_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SINCH_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SINCH_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
