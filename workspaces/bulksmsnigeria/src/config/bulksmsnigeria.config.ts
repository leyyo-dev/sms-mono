import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsBulksmsnigeriaConfig`, its token in `.configure(...)`. */
export const SMS_BULKSMSNIGERIA_CONFIG = FQN.of('SmsBulksmsnigeriaConfig');

/** The address of BulkSMSNigeria's API when the options give none. */
export const SMS_BULKSMSNIGERIA_BASE_URL = 'https://www.bulksmsnigeria.com';

/**
 * The options of a BulkSMSNigeria connection: the API token of the account, sent as a Bearer
 * token, and the optional fields of `POST /api/v2/sms`.
 */
export interface SmsBulksmsnigeriaOptions extends SmsOptions {
  /** The API token of the account, sent as a Bearer token. */
  readonly apiToken: string;
  /**
   * `gateway`: the route of the messages (`direct-refund`, `international`, `corporate`,
   * `direct-corporate`, `otp`); BulkSMSNigeria's default (`direct-refund`) when missing.
   */
  readonly gateway?: string | undefined;
  /**
   * `callback_url`: the address BulkSMSNigeria posts the final status of every recipient to, as
   * JSON; no delivery reports when missing.
   */
  readonly callbackUrl?: string | undefined;
  /** The address of the API; `https://www.bulksmsnigeria.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the callback address: the query parameter `secret` of that address, checked by
   * `report` (BulkSMSNigeria signs no callback).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a BulkSMSNigeria connection, `SMS_BULKSMSNIGERIA_*`, read only when a connection
 * uses it (`.configure(SMS_BULKSMSNIGERIA_CONFIG)`).
 */
@Config(SMS_BULKSMSNIGERIA_CONFIG, { prefix: 'SMS_BULKSMSNIGERIA', onDemand: true })
export class SmsBulksmsnigeriaConfig implements SmsBulksmsnigeriaOptions {
  /** `SMS_BULKSMSNIGERIA_API_TOKEN`: the API token of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiToken!: string;
  /** `SMS_BULKSMSNIGERIA_GATEWAY`: the route of the messages; `direct-refund` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  gateway: string | undefined;
  /** `SMS_BULKSMSNIGERIA_CALLBACK_URL`: where BulkSMSNigeria posts the final statuses. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_BULKSMSNIGERIA_BASE_URL`: the address of the API; `https://www.bulksmsnigeria.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_BULKSMSNIGERIA_FROM`: the sender of the messages that give none (BulkSMSNigeria needs one). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_BULKSMSNIGERIA_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_BULKSMSNIGERIA_EAGER`: the connection opens at start; off when missing (it opens on its
   * first send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_BULKSMSNIGERIA_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_BULKSMSNIGERIA_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
