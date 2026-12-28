import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsAspsmsConfig`, its token in `.configure(...)`. */
export const SMS_ASPSMS_CONFIG = FQN.of('SmsAspsmsConfig');

/** The address of ASPSMS's JSON API when the options give none. */
export const SMS_ASPSMS_BASE_URL = 'https://json.aspsms.com';

/**
 * The options of an ASPSMS connection: the userkey and the password of the account, which ASPSMS
 * takes in the JSON body of every call (`UserName`, `Password`).
 */
export interface SmsAspsmsOptions extends SmsOptions {
  /** The userkey of the account, sent as `UserName` in the body. */
  readonly userKey: string;
  /** The API password of the account, sent as `Password` in the body. */
  readonly password: string;
  /**
   * The address ASPSMS calls with the delivery notifications of every message, with
   * `?secret=<reportSecret>` in it; the driver appends the fields it reads. At most 200
   * characters with them. No notifications when missing.
   */
  readonly callbackUrl?: string | undefined;
  /** `AffiliateID`: the affiliate id of an ASPSMS partner; none when missing. */
  readonly affiliateId?: string | undefined;
  /** The address of the API; `https://json.aspsms.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the callback address: the query parameter `secret` of that address, checked by
   * `report` (ASPSMS signs no notification).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an ASPSMS connection, `SMS_ASPSMS_*`, read only when a connection uses it
 * (`.configure(SMS_ASPSMS_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_ASPSMS_CONFIG, { prefix: 'SMS_ASPSMS', onDemand: true })
export class SmsAspsmsConfig implements SmsAspsmsOptions {
  /** `SMS_ASPSMS_USER_KEY`: the userkey of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  userKey!: string;
  /** `SMS_ASPSMS_PASSWORD`: the API password of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_ASPSMS_CALLBACK_URL`: where ASPSMS sends the delivery notifications, with `?secret=`. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_ASPSMS_AFFILIATE_ID`: the affiliate id of an ASPSMS partner. */
  @Field('leyyo.core.PlainText | undefined')
  affiliateId: string | undefined;
  /** `SMS_ASPSMS_BASE_URL`: the address of the API; `https://json.aspsms.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_ASPSMS_FROM`: the sender of the messages that give none; ASPSMS needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_ASPSMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_ASPSMS_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_ASPSMS_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_ASPSMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
