import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmspohConfig`, its token in `.configure(...)`. */
export const SMS_SMSPOH_CONFIG = FQN.of('SmsSmspohConfig');

/** The address of SMSPoh's REST API v3 when the options give none. */
export const SMS_SMSPOH_BASE_URL = 'https://v3.smspoh.com/api/rest';

/**
 * The options of an SMSPoh connection: the API key and the API secret of an API v3 credential, made
 * under "Accounts & Security", "API Credentials" of the dashboard and sent as the username and the
 * password of Basic. The credentials of the older API do not work with v3.
 */
export interface SmsSmspohOptions extends SmsOptions {
  /** The API key, the username of Basic. */
  readonly apiKey: string;
  /** The API secret, the password of Basic. */
  readonly apiSecret: string;
  /**
   * `encryptKey`: SMSPoh keeps the text of every message encrypted with this key (`encrypt`); it
   * advises that for one-time codes and financial messages. Without the key the text cannot be read
   * back from SMSPoh. Kept as it is when missing.
   */
  readonly encryptKey?: string | undefined;
  /** `test`: every message is a test message of SMSPoh; off when missing. */
  readonly isTest?: boolean | undefined;
  /**
   * `deliveryReceiptUrl`: the address SMSPoh posts the delivery reports of every message to, with
   * `?secret=<reportSecret>` in it; the one of the account's settings when missing.
   */
  readonly callbackUrl?: string | undefined;
  /**
   * The secret of the callback address: the query parameter `secret` of that address, checked by
   * `report` (SMSPoh signs no delivery report).
   */
  readonly reportSecret?: string | undefined;
  /** The address of the API; `https://v3.smspoh.com/api/rest` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of an SMSPoh connection, `SMS_SMSPOH_*`, read only when a connection uses it
 * (`.configure(SMS_SMSPOH_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SMSPOH_CONFIG, { prefix: 'SMS_SMSPOH', onDemand: true })
export class SmsSmspohConfig implements SmsSmspohOptions {
  /** `SMS_SMSPOH_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  apiKey!: string;
  /** `SMS_SMSPOH_API_SECRET`: the API secret. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiSecret!: string;
  /** `SMS_SMSPOH_ENCRYPT_KEY`: the key SMSPoh keeps the texts encrypted with; not encrypted when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  encryptKey: string | undefined;
  /** `SMS_SMSPOH_IS_TEST`: every message is a test message; off when missing. */
  @Field('boolean | undefined')
  isTest: boolean | undefined;
  /** `SMS_SMSPOH_CALLBACK_URL`: where the delivery reports are posted, with `?secret=`. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_SMSPOH_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSPOH_BASE_URL`: the address of the API; `https://v3.smspoh.com/api/rest` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSPOH_FROM`: the sender ID of the messages that give none, in its exact case; SMSPoh needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SMSPOH_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSPOH_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSPOH_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
