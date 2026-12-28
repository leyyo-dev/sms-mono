import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSendpkConfig`, its token in `.configure(...)`. */
export const SMS_SENDPK_CONFIG = FQN.of('SmsSendpkConfig');

/** The address of SendPK's API when the options give none. */
export const SMS_SENDPK_BASE_URL = 'https://sendpk.com';

/** The options of a SendPK connection: the API key of the account, sent in the body of every call. */
export interface SmsSendpkOptions extends SmsOptions {
  /** The API key of the account (Profile, API Key), sent as `api_key` in the body of every call. */
  readonly apiKey: string;
  /**
   * `type=unicode` on every message: for templates whose own wording is not Latin (Urdu), which
   * the driver never sees. Without it only a message with such a value goes as Unicode.
   */
  readonly unicode?: boolean | undefined;
  /**
   * `ported=1` on every message: SendPK looks up the real network of each number first. A paid
   * service, on top of the price of the message.
   */
  readonly ported?: boolean | undefined;
  /** The address of the API; `https://sendpk.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a SendPK connection, `SMS_SENDPK_*`, read only when a connection uses it
 * (`.configure(SMS_SENDPK_CONFIG)`).
 */
@Config(SMS_SENDPK_CONFIG, { prefix: 'SMS_SENDPK', onDemand: true })
export class SmsSendpkConfig implements SmsSendpkOptions {
  /** `SMS_SENDPK_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_SENDPK_UNICODE`: every message as Unicode, for templates that are not Latin; off when missing. */
  @Field('boolean | undefined')
  unicode: boolean | undefined;
  /** `SMS_SENDPK_PORTED`: the paid lookup of ported numbers on every message; off when missing. */
  @Field('boolean | undefined')
  ported: boolean | undefined;
  /** `SMS_SENDPK_BASE_URL`: the address of the API; `https://sendpk.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SENDPK_FROM`: the approved sender ID of the messages that give none. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SENDPK_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SENDPK_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SENDPK_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
