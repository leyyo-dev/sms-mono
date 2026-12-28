import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsKavenegarConfig`, its token in `.configure(...)`. */
export const SMS_KAVENEGAR_CONFIG = FQN.of('SmsKavenegarConfig');

/** The address of Kavenegar's API when the options give none. */
export const SMS_KAVENEGAR_BASE_URL = 'https://api.kavenegar.com';

/**
 * The options of a Kavenegar connection: the API key of the account, which Kavenegar takes only in
 * the path of the address (`/v1/<key>/sms/send.json`). The driver keeps it out of its errors, logs
 * and metrics.
 */
export interface SmsKavenegarOptions extends SmsOptions {
  /** The API key of the account, sent in the path of every call. */
  readonly apiKey: string;
  /**
   * The address of the API; `https://api.kavenegar.com` when missing (a proxy, a test). Never with
   * the key in it: errors of the setup show this address.
   */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Kavenegar connection, `SMS_KAVENEGAR_*`, read only when a connection uses it
 * (`.configure(SMS_KAVENEGAR_CONFIG)`).
 */
@Config(SMS_KAVENEGAR_CONFIG, { prefix: 'SMS_KAVENEGAR', onDemand: true })
export class SmsKavenegarConfig implements SmsKavenegarOptions {
  /** `SMS_KAVENEGAR_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_KAVENEGAR_BASE_URL`: the address of the API; `https://api.kavenegar.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_KAVENEGAR_FROM`: the line of the messages that give none; the account's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_KAVENEGAR_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_KAVENEGAR_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_KAVENEGAR_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
