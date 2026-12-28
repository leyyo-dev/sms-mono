import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsClickatellConfig`, its token in `.configure(...)`. */
export const SMS_CLICKATELL_CONFIG = FQN.of('SmsClickatellConfig');

/** The address of Clickatell's One API when the options give none. */
export const SMS_CLICKATELL_BASE_URL = 'https://platform.clickatell.com';

/**
 * The options of a Clickatell connection: the API key of a One API integration of the Clickatell
 * portal, sent as `Authorization: <apiKey>` with every request.
 */
export interface SmsClickatellOptions extends SmsOptions {
  /** The API key of the One API integration (the portal's integration settings). */
  readonly apiKey: string;
  /** The address of the API; `https://platform.clickatell.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address Clickatell posts the status callbacks to: the query parameter
   * `secret` of that address, checked by `report` (Clickatell signs no callback).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Clickatell connection, `SMS_CLICKATELL_*`, read only when a connection uses it
 * (`.configure(SMS_CLICKATELL_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_CLICKATELL_CONFIG, { prefix: 'SMS_CLICKATELL', onDemand: true })
export class SmsClickatellConfig implements SmsClickatellOptions {
  /** `SMS_CLICKATELL_API_KEY`: the API key of the One API integration. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_CLICKATELL_BASE_URL`: the address of the API; `https://platform.clickatell.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_CLICKATELL_REPORT_SECRET`: the secret of the address of the status callbacks. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /**
   * `SMS_CLICKATELL_FROM`: the sender of the messages that give none, a two-way number of the
   * integration; the integration's own sender when missing.
   */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_CLICKATELL_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_CLICKATELL_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_CLICKATELL_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
