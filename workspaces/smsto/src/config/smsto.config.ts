import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmstoConfig`, its token in `.configure(...)`. */
export const SMS_SMSTO_CONFIG = FQN.of('SmsSmstoConfig');

/** The address of SMS.to's API when the options give none. */
export const SMS_SMSTO_BASE_URL = 'https://api.sms.to';

/**
 * The options of an SMS.to connection: the API key of the account, sent as a Bearer token, and
 * the optional fields of `POST /sms/send`.
 */
export interface SmsSmstoOptions extends SmsOptions {
  /** The API key of the account, sent as a Bearer token. */
  readonly apiKey: string;
  /**
   * `callback_url`: the address SMS.to posts the status updates of every message to; the default
   * callback address of the account's settings when missing. An address ending in `#json` gets
   * JSON, any other a form.
   */
  readonly callbackUrl?: string | undefined;
  /** `bypass_optout`: send also to recipients who opted out; SMS.to's default (`false`) when missing. */
  readonly bypassOptout?: boolean | undefined;
  /** The address of the API; `https://api.sms.to` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the callback address: the query parameter `secret` of that address, checked by
   * `report` (SMS.to signs no callback).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an SMS.to connection, `SMS_SMSTO_*`, read only when a connection uses it
 * (`.configure(SMS_SMSTO_CONFIG)`).
 */
@Config(SMS_SMSTO_CONFIG, { prefix: 'SMS_SMSTO', onDemand: true })
export class SmsSmstoConfig implements SmsSmstoOptions {
  /** `SMS_SMSTO_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_SMSTO_CALLBACK_URL`: where SMS.to posts the status updates; the account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_SMSTO_BYPASS_OPTOUT`: send also to recipients who opted out. */
  @Field('boolean | undefined')
  bypassOptout: boolean | undefined;
  /** `SMS_SMSTO_BASE_URL`: the address of the API; `https://api.sms.to` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSTO_FROM`: the sender of the messages that give none; the account's default sender when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SMSTO_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSTO_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSTO_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSTO_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
