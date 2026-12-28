import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmsmasivosConfig`, its token in `.configure(...)`. */
export const SMS_SMSMASIVOS_CONFIG = FQN.of('SmsSmsmasivosConfig');

/** The address of SMS Masivos's API when the options give none. */
export const SMS_SMSMASIVOS_BASE_URL = 'https://api.smsmasivos.com.mx';

/**
 * The options of an SMS Masivos connection: the API key of the account, sent as the header
 * `apikey` of every call.
 */
export interface SmsSmsmasivosOptions extends SmsOptions {
  /** The API key of the account, sent as the header `apikey`. */
  readonly apiKey: string;
  /**
   * `sandbox: 1` on every message: SMS Masivos checks and answers it, but delivers and charges
   * nothing (up to 100 a day).
   */
  readonly sandbox?: boolean | undefined;
  /**
   * The longest text in characters of the GSM alphabet, 160 when missing: the documented limit.
   * Raise it only for an account that takes longer texts.
   */
  readonly maxTextLength?: number | undefined;
  /** The address of the API; `https://api.smsmasivos.com.mx` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address SMS Masivos calls with the delivery reports: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no call).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an SMS Masivos connection, `SMS_SMSMASIVOS_*`, read only when a connection uses it
 * (`.configure(SMS_SMSMASIVOS_CONFIG)`).
 */
@Config(SMS_SMSMASIVOS_CONFIG, { prefix: 'SMS_SMSMASIVOS', onDemand: true })
export class SmsSmsmasivosConfig implements SmsSmsmasivosOptions {
  /** `SMS_SMSMASIVOS_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_SMSMASIVOS_SANDBOX`: every message in the sandbox, nothing delivered; off when missing. */
  @Field('boolean | undefined')
  sandbox: boolean | undefined;
  /** `SMS_SMSMASIVOS_MAX_TEXT_LENGTH`: the longest text of the account; 160 when missing. */
  @Field('leyyo.core.Integer | undefined')
  maxTextLength: number | undefined;
  /** `SMS_SMSMASIVOS_BASE_URL`: the address of the API; `https://api.smsmasivos.com.mx` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSMASIVOS_FROM`: the contracted sender name of the messages that give none; the default sender when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SMSMASIVOS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSMASIVOS_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSMASIVOS_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSMASIVOS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
