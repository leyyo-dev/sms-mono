import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsVerimorConfig`, its token in `.configure(...)`. */
export const SMS_VERIMOR_CONFIG = FQN.of('SmsVerimorConfig');

/** The address of Verimor's SMS API when the options give none. */
export const SMS_VERIMOR_BASE_URL = 'https://sms.verimor.com.tr';

/**
 * The character coding of the texts (`datacoding`): `0` GSM-7, `1` GSM-7 with the Turkish single
 * shift table, `2` UCS-2.
 */
export type SmsVerimorDatacoding = '0' | '1' | '2';

/** The İYS recipient type of a commercial message (`iys_recipient_type`). */
export type SmsVerimorIysRecipientType = 'BIREYSEL' | 'TACIR';

/**
 * The options of a Verimor connection: the account's user name (its 12-digit number) and the API
 * password set in its online management (OİM), both sent in the body of every send.
 */
export interface SmsVerimorOptions extends SmsOptions {
  /** The user name of the account: its number, 12 digits (`90850...`). */
  readonly username: string;
  /** The API password of the account. */
  readonly password: string;
  /**
   * `datacoding`: the character coding of every text; chosen from the text when missing (`0`
   * for GSM-7, `1` when only Turkish letters are outside it, else `2`), and left to Verimor for
   * a message with a recipient abroad.
   */
  readonly datacoding?: SmsVerimorDatacoding | undefined;
  /** `is_commercial`: the messages are commercial, checked against the İYS consents. */
  readonly isCommercial?: boolean | undefined;
  /** `iys_recipient_type`: `BIREYSEL` or `TACIR`; required with `isCommercial`. */
  readonly iysRecipientType?: SmsVerimorIysRecipientType | undefined;
  /** The address of the API; `https://sms.verimor.com.tr` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Verimor connection, `SMS_VERIMOR_*`, read only when a connection uses it
 * (`.configure(SMS_VERIMOR_CONFIG)`).
 */
@Config(SMS_VERIMOR_CONFIG, { prefix: 'SMS_VERIMOR', onDemand: true })
export class SmsVerimorConfig implements SmsVerimorOptions {
  /** `SMS_VERIMOR_USERNAME`: the user name, the account's number. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_VERIMOR_PASSWORD`: the API password. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_VERIMOR_DATACODING`: `0`, `1` or `2`; chosen from the text when missing. */
  @Field("'0' | '1' | '2' | undefined")
  datacoding: SmsVerimorDatacoding | undefined;
  /** `SMS_VERIMOR_IS_COMMERCIAL`: whether the messages are commercial. */
  @Field('boolean | undefined')
  isCommercial: boolean | undefined;
  /** `SMS_VERIMOR_IYS_RECIPIENT_TYPE`: `BIREYSEL` or `TACIR`, for commercial messages. */
  @Field("'BIREYSEL' | 'TACIR' | undefined")
  iysRecipientType: SmsVerimorIysRecipientType | undefined;
  /** `SMS_VERIMOR_BASE_URL`: the address of the API; `https://sms.verimor.com.tr` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_VERIMOR_FROM`: the sender of the messages that give none (an approved header); the account's first header when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_VERIMOR_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_VERIMOR_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_VERIMOR_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_VERIMOR_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
