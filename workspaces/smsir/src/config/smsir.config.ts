import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmsirConfig`, its token in `.configure(...)`. */
export const SMS_SMSIR_CONFIG = FQN.of('SmsSmsirConfig');

/** The address of SMS.ir's API when the options give none. */
export const SMS_SMSIR_BASE_URL = 'https://api.sms.ir/v1';

/**
 * The options of an SMS.ir connection: an API key of the developer page of the panel, sent as the
 * header `X-API-KEY`, and the line the texts go from. A line number (`30004505000017`) is longer
 * than a sender of the base, so it is an option of the connection and a `from` is refused.
 */
export interface SmsSmsirOptions extends SmsOptions {
  /** The API key, sent as the header `X-API-KEY`; a Sandbox key sends nothing real. */
  readonly apiKey: string;
  /**
   * The line of the account the texts go from (`lineNumber`), digits only: `30004505000017`.
   * Without it only templates are sent, which SMS.ir sends from a line of its own.
   */
  readonly lineNumber?: string | undefined;
  /** The address of the API with its version; `https://api.sms.ir/v1` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of an SMS.ir connection, `SMS_SMSIR_*`, read only when a connection uses it
 * (`.configure(SMS_SMSIR_CONFIG)`).
 */
@Config(SMS_SMSIR_CONFIG, { prefix: 'SMS_SMSIR', onDemand: true })
export class SmsSmsirConfig implements SmsSmsirOptions {
  /** `SMS_SMSIR_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_SMSIR_LINE_NUMBER`: the line the texts go from; only templates without it. */
  @Field('leyyo.core.PlainText | undefined')
  lineNumber: string | undefined;
  /** `SMS_SMSIR_BASE_URL`: the address of the API; `https://api.sms.ir/v1` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSIR_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSIR_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSIR_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
