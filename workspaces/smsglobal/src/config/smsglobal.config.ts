import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmsglobalConfig`, its token in `.configure(...)`. */
export const SMS_SMSGLOBAL_CONFIG = FQN.of('SmsSmsglobalConfig');

/** The address of SMSGlobal's REST API when the options give none. */
export const SMS_SMSGLOBAL_BASE_URL = 'https://api.smsglobal.com';

/**
 * The options of an SMSGlobal connection: the API key and secret made in MXT. Every request is
 * signed with them (`Authorization: MAC ...`).
 */
export interface SmsSmsglobalOptions extends SmsOptions {
  /** The API key: `id` of the `Authorization` header. */
  readonly apiKey: string;
  /** The API secret: the key of the HMAC-SHA256 of every request, never sent. */
  readonly apiSecret: string;
  /** The address of the API (a proxy, a test); `SMS_SMSGLOBAL_BASE_URL` when missing. */
  readonly baseUrl?: string | undefined;
  /**
   * `notifyUrl` of every message: where SMSGlobal posts its status updates, with
   * `?secret=<reportSecret>` for `report`; none when missing (delivery receipts must be on in MXT).
   */
  readonly notifyUrl?: string | undefined;
  /**
   * The secret of the `notifyUrl`: the query parameter `secret` of that address, checked by
   * `report` (SMSGlobal signs no post-back).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an SMSGlobal connection, `SMS_SMSGLOBAL_*`, read only when a connection uses it
 * (`.configure(SMS_SMSGLOBAL_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SMSGLOBAL_CONFIG, { prefix: 'SMS_SMSGLOBAL', onDemand: true })
export class SmsSmsglobalConfig implements SmsSmsglobalOptions {
  /** `SMS_SMSGLOBAL_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  apiKey!: string;
  /** `SMS_SMSGLOBAL_API_SECRET`: the API secret. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiSecret!: string;
  /** `SMS_SMSGLOBAL_BASE_URL`: the address of the API; `https://api.smsglobal.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSGLOBAL_NOTIFY_URL`: where SMSGlobal posts the status updates; none when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  notifyUrl: string | undefined;
  /** `SMS_SMSGLOBAL_FROM`: the sender of the messages that give none (`origin`). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /**
   * `SMS_SMSGLOBAL_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no
   * limit.
   */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSGLOBAL_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSGLOBAL_REPORT_SECRET`: the secret of the `notifyUrl`. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSGLOBAL_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
