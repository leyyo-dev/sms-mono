import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsBandwidthConfig`, its token in `.configure(...)`. */
export const SMS_BANDWIDTH_CONFIG = FQN.of('SmsBandwidthConfig');

/** The address of Bandwidth's Messaging API when the options give none. */
export const SMS_BANDWIDTH_BASE_URL = 'https://messaging.bandwidth.com';

/** The OAuth 2.0 token endpoint of Bandwidth when the options give none. */
export const SMS_BANDWIDTH_TOKEN_URL = 'https://api.bandwidth.com/api/v1/oauth2/token';

/** `priority` of a message: `high` only for critical messages, Bandwidth says. */
export type SmsBandwidthPriority = 'default' | 'high';

/**
 * The options of a Bandwidth connection: the OAuth 2.0 client credentials, the account and the
 * messaging application, and the optional fields of the Messaging API v2.
 */
export interface SmsBandwidthOptions extends SmsOptions {
  /** The client id of the account's OAuth 2.0 client credentials. */
  readonly clientId: string;
  /** The client secret of the credentials. */
  readonly clientSecret: string;
  /** The Bandwidth account id, the `{accountId}` of the address. */
  readonly accountId: string;
  /**
   * `applicationId`: the messaging application; its callback address gets the delivery reports.
   */
  readonly applicationId: string;
  /** `priority`: `default` or `high`; Bandwidth's (`default`) when missing. */
  readonly priority?: SmsBandwidthPriority | undefined;
  /**
   * The address of the Messaging API; `https://messaging.bandwidth.com` when missing (a proxy, a
   * test server).
   */
  readonly baseUrl?: string | undefined;
  /**
   * The OAuth 2.0 token endpoint; `https://api.bandwidth.com/api/v1/oauth2/token` when missing (a
   * proxy, a test server).
   */
  readonly tokenUrl?: string | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of the application's callback address, checked by `report`.
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Bandwidth connection, `SMS_BANDWIDTH_*`, read only when a connection uses it
 * (`.configure(SMS_BANDWIDTH_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_BANDWIDTH_CONFIG, { prefix: 'SMS_BANDWIDTH', onDemand: true })
export class SmsBandwidthConfig implements SmsBandwidthOptions {
  /** `SMS_BANDWIDTH_CLIENT_ID`: the client id of the OAuth 2.0 credentials. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  clientId!: string;
  /** `SMS_BANDWIDTH_CLIENT_SECRET`: the client secret of the credentials. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  clientSecret!: string;
  /** `SMS_BANDWIDTH_ACCOUNT_ID`: the Bandwidth account id. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  accountId!: string;
  /** `SMS_BANDWIDTH_APPLICATION_ID`: the messaging application. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  applicationId!: string;
  /** `SMS_BANDWIDTH_PRIORITY`: `default` or `high`; Bandwidth's when missing. */
  @Field("'default' | 'high' | undefined")
  priority: SmsBandwidthPriority | undefined;
  /** `SMS_BANDWIDTH_BASE_URL`: the address of the API; `https://messaging.bandwidth.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_BANDWIDTH_TOKEN_URL`: the OAuth 2.0 token endpoint; Bandwidth's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  tokenUrl: string | undefined;
  /** `SMS_BANDWIDTH_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_BANDWIDTH_FROM`: the sender of the messages that give none (a Bandwidth number, a sender id). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_BANDWIDTH_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_BANDWIDTH_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_BANDWIDTH_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
