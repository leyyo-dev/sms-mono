import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsEbulksmsConfig`, its token in `.configure(...)`. */
export const SMS_EBULKSMS_CONFIG = FQN.of('SmsEbulksmsConfig');

/** The address of EbulkSMS's API when the options give none. */
export const SMS_EBULKSMS_BASE_URL = 'https://api.ebulksms.com';

/**
 * The options of an EbulkSMS connection: the username and the API key of the account, sent in the
 * body of every message.
 */
export interface SmsEbulksmsOptions extends SmsOptions {
  /** The username of the account, its e-mail address, sent as `username`. */
  readonly username: string;
  /** The API key of the account, sent as `apikey`. */
  readonly apiKey: string;
  /**
   * `dndsender: "1"` on every message: it also reaches numbers on the do-not-disturb list, under a
   * fixed sender ID of EbulkSMS instead of the one of the message.
   */
  readonly dndSender?: boolean | undefined;
  /** The address of the API; `https://api.ebulksms.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of an EbulkSMS connection, `SMS_EBULKSMS_*`, read only when a connection uses it
 * (`.configure(SMS_EBULKSMS_CONFIG)`).
 */
@Config(SMS_EBULKSMS_CONFIG, { prefix: 'SMS_EBULKSMS', onDemand: true })
export class SmsEbulksmsConfig implements SmsEbulksmsOptions {
  /** `SMS_EBULKSMS_USERNAME`: the username of the account, its e-mail address. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_EBULKSMS_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_EBULKSMS_DND_SENDER`: also reach numbers on the do-not-disturb list; off when missing. */
  @Field('boolean | undefined')
  dndSender: boolean | undefined;
  /** `SMS_EBULKSMS_BASE_URL`: the address of the API; `https://api.ebulksms.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_EBULKSMS_FROM`: the sender of the messages that give none; EbulkSMS needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_EBULKSMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_EBULKSMS_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_EBULKSMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
