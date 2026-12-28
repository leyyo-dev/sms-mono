import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsTyntecConfig`, its token in `.configure(...)`. */
export const SMS_TYNTEC_CONFIG = FQN.of('SmsTyntecConfig');

/** The address of tyntec's API when the options give none. */
export const SMS_TYNTEC_BASE_URL = 'https://api.tyntec.com';

/**
 * The options of a tyntec connection: the API key of the account, sent in `apikey`, and the
 * optional callback address of the delivery reports.
 */
export interface SmsTyntecOptions extends SmsOptions {
  /** The API key of the account, sent in the header `apikey`. */
  readonly apiKey: string;
  /**
   * `callbackUrl`: the address tyntec posts the delivery reports of every message to; no delivery
   * reports when missing.
   */
  readonly callbackUrl?: string | undefined;
  /** The address of the API; `https://api.tyntec.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the callback address: the query parameter `secret` of that address, checked by
   * `report` (tyntec signs no delivery report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a tyntec connection, `SMS_TYNTEC_*`, read only when a connection uses it
 * (`.configure(SMS_TYNTEC_CONFIG)`).
 */
@Config(SMS_TYNTEC_CONFIG, { prefix: 'SMS_TYNTEC', onDemand: true })
export class SmsTyntecConfig implements SmsTyntecOptions {
  /** `SMS_TYNTEC_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_TYNTEC_CALLBACK_URL`: where tyntec posts the delivery reports; none when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_TYNTEC_BASE_URL`: the address of the API; `https://api.tyntec.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_TYNTEC_FROM`: the sender of the messages that give none; tyntec needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_TYNTEC_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_TYNTEC_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_TYNTEC_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_TYNTEC_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
