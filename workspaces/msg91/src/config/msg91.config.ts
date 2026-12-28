import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsMsg91Config`, its token in `.configure(...)`. */
export const SMS_MSG91_CONFIG = FQN.of('SmsMsg91Config');

/** The address of MSG91's API when the options give none. */
export const SMS_MSG91_BASE_URL = 'https://control.msg91.com';

/**
 * The options of an MSG91 connection: the account's auth key, sent in the `authkey` header of
 * every call.
 */
export interface SmsMsg91Options extends SmsOptions {
  /** The auth key of the account (MSG91 panel, API section), with the permission to send SMS. */
  readonly authKey: string;
  /** The address of the API; `https://control.msg91.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address MSG91 posts the delivery reports to: the query parameter `secret`
   * of that address, checked by `report` (MSG91 signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an MSG91 connection, `SMS_MSG91_*`, read only when a connection uses it
 * (`.configure(SMS_MSG91_CONFIG)`).
 */
@Config(SMS_MSG91_CONFIG, { prefix: 'SMS_MSG91', onDemand: true })
export class SmsMsg91Config implements SmsMsg91Options {
  /** `SMS_MSG91_AUTH_KEY`: the auth key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  authKey!: string;
  /** `SMS_MSG91_BASE_URL`: the address of the API; `https://control.msg91.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_MSG91_FROM`: the sender id of the messages that give none; the template's sender when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_MSG91_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_MSG91_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_MSG91_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_MSG91_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
