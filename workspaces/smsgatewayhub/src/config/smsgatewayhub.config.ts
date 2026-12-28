import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmsgatewayhubConfig`, its token in `.configure(...)`. */
export const SMS_SMSGATEWAYHUB_CONFIG = FQN.of('SmsSmsgatewayhubConfig');

/** The address of SMSGatewayHub's API when the options give none. */
export const SMS_SMSGATEWAYHUB_BASE_URL = 'https://www.smsgatewayhub.com';

/**
 * The channel of the messages (`Channel`): `transactional` (2, also service messages),
 * `promotional` (1), `otp` (OTP) or `international` (INT, which needs no DLT ids).
 */
export type SmsSmsgatewayhubChannel = 'transactional' | 'promotional' | 'otp' | 'international';

/**
 * The options of an SMSGatewayHub connection: the API key of the account, sent in the body of
 * every call, and the DLT registration of its messages to India.
 */
export interface SmsSmsgatewayhubOptions extends SmsOptions {
  /** The API key of the account, under "API Settings" of the panel. */
  readonly apiKey: string;
  /** The channel of every message; `transactional` when missing. */
  readonly channel?: SmsSmsgatewayhubChannel | undefined;
  /** The DLT Principal Entity ID; required but for the channel `international`. */
  readonly entityId?: string | undefined;
  /**
   * The id of the DLT content template every text of the connection matches; required but for the
   * channel `international`. Texts of another template go through another connection.
   */
  readonly dltTemplateId?: string | undefined;
  /** The id of the route assigned to the account (`Route`); the account's own when missing. */
  readonly route?: string | undefined;
  /** The address of the API; `https://www.smsgatewayhub.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address of the webhook set in the panel: its query parameter `secret`,
   * checked by `report` (SMSGatewayHub documents no signature).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an SMSGatewayHub connection, `SMS_SMSGATEWAYHUB_*`, read only when a connection
 * uses it (`.configure(SMS_SMSGATEWAYHUB_CONFIG)`). The driver uses no SDK, so there are no
 * aliases.
 */
@Config(SMS_SMSGATEWAYHUB_CONFIG, { prefix: 'SMS_SMSGATEWAYHUB', onDemand: true })
export class SmsSmsgatewayhubConfig implements SmsSmsgatewayhubOptions {
  /** `SMS_SMSGATEWAYHUB_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_SMSGATEWAYHUB_CHANNEL`: `transactional`, `promotional`, `otp` or `international`; `transactional` when missing. */
  @Field("'transactional' | 'promotional' | 'otp' | 'international' | undefined")
  channel: SmsSmsgatewayhubChannel | undefined;
  /** `SMS_SMSGATEWAYHUB_ENTITY_ID`: the DLT Principal Entity ID; required but for `international`. */
  @Field('leyyo.core.PlainText | undefined')
  entityId: string | undefined;
  /** `SMS_SMSGATEWAYHUB_DLT_TEMPLATE_ID`: the DLT content template of the texts; required but for `international`. */
  @Field('leyyo.core.PlainText | undefined')
  dltTemplateId: string | undefined;
  /** `SMS_SMSGATEWAYHUB_ROUTE`: the id of the route assigned to the account. */
  @Field('leyyo.core.PlainText | undefined')
  route: string | undefined;
  /** `SMS_SMSGATEWAYHUB_BASE_URL`: the address of the API; `https://www.smsgatewayhub.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSGATEWAYHUB_FROM`: the sender ID of the messages that give none, a DLT header of 6 characters to India; SMSGatewayHub needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SMSGATEWAYHUB_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSGATEWAYHUB_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSGATEWAYHUB_REPORT_SECRET`: the secret of the address of the webhook. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSGATEWAYHUB_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
