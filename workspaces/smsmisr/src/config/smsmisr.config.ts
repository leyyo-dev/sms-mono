import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmsmisrConfig`, its token in `.configure(...)`. */
export const SMS_SMSMISR_CONFIG = FQN.of('SmsSmsmisrConfig');

/** The address of the SMS Misr API v2 when the options give none. */
export const SMS_SMSMISR_BASE_URL = 'https://api.smsmisr.com/api/v2';

/** The address of SMS Misr's simulator, which sends nothing and costs nothing. */
export const SMS_SMSMISR_SANDBOX_BASE_URL = 'https://api.smsmisr.com/sandbox/api/v2';

/**
 * The options of an SMS Misr connection: the account ID and an API key, made under "Integrations"
 * of the account, sent as the header `X-Client-Id` and as Bearer.
 */
export interface SmsSmsmisrOptions extends SmsOptions {
  /** The account ID, sent as the header `X-Client-Id`. */
  readonly clientId: string;
  /** The API key, with the permission "Send SMS", and "SMS OTP" for templates. */
  readonly apiKey: string;
  /**
   * The address of the API with its path; `https://api.smsmisr.com/api/v2` when missing (the
   * simulator, the own domain of a reseller, a proxy, a test).
   */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of an SMS Misr connection, `SMS_SMSMISR_*`, read only when a connection uses it
 * (`.configure(SMS_SMSMISR_CONFIG)`).
 */
@Config(SMS_SMSMISR_CONFIG, { prefix: 'SMS_SMSMISR', onDemand: true })
export class SmsSmsmisrConfig implements SmsSmsmisrOptions {
  /** `SMS_SMSMISR_CLIENT_ID`: the account ID. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  clientId!: string;
  /** `SMS_SMSMISR_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_SMSMISR_BASE_URL`: the address of the API; `https://api.smsmisr.com/api/v2` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSMISR_FROM`: the approved sender of the messages that give none, in its exact case. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SMSMISR_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSMISR_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSMISR_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
