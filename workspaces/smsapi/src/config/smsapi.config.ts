import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmsapiConfig`, its token in `.configure(...)`. */
export const SMS_SMSAPI_CONFIG = FQN.of('SmsSmsapiConfig');

/** The address of SMSAPI's HTTP API when the options give none: the international service. */
export const SMS_SMSAPI_BASE_URL = 'https://api.smsapi.com';

/** The address of the Polish service of SMSAPI (smsapi.pl), for its accounts. */
export const SMS_SMSAPI_BASE_URL_PL = 'https://api.smsapi.pl';

/**
 * The options of an SMSAPI connection: an OAuth token of the account (`Authorization: Bearer`),
 * made under "OAuth Tokens" (smsapi.com) or "Tokeny API" (smsapi.pl) of the customer portal.
 */
export interface SmsSmsapiOptions extends SmsOptions {
  /** The OAuth token of the account, with the SMS scope; sent as `Authorization: Bearer <token>`. */
  readonly token: string;
  /**
   * The address of the API: `https://api.smsapi.com` when missing; `https://api.smsapi.pl`
   * (`SMS_SMSAPI_BASE_URL_PL`) for an account of smsapi.pl, the backup `https://api2.smsapi.com`,
   * a proxy or a test.
   */
  readonly baseUrl?: string | undefined;
  /**
   * `notify_url`: where SMSAPI sends the delivery reports of the messages; the callback address of
   * the customer portal when missing.
   */
  readonly notifyUrl?: string | undefined;
  /**
   * The secret of the address the provider calls with the delivery reports: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an SMSAPI connection, `SMS_SMSAPI_*`, read only when a connection uses it
 * (`.configure(SMS_SMSAPI_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SMSAPI_CONFIG, { prefix: 'SMS_SMSAPI', onDemand: true })
export class SmsSmsapiConfig implements SmsSmsapiOptions {
  /** `SMS_SMSAPI_TOKEN`: the OAuth token of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  token!: string;
  /** `SMS_SMSAPI_BASE_URL`: the address of the API; `https://api.smsapi.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSAPI_NOTIFY_URL`: where SMSAPI sends the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  notifyUrl: string | undefined;
  /** `SMS_SMSAPI_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSAPI_FROM`: the sender of the messages that give none (an active sender name); SMSAPI's `Test` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SMSAPI_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSAPI_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSAPI_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
