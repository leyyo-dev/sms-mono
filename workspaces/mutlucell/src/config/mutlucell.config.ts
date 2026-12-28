import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsMutlucellConfig`, its token in `.configure(...)`. */
export const SMS_MUTLUCELL_CONFIG = FQN.of('SmsMutlucellConfig');

/** The address of Mutlucell's SMS gateway when the options give none. */
export const SMS_MUTLUCELL_BASE_URL = 'https://smsgw.mutlucell.com';

/** The character set of the texts (`charset`). */
export type SmsMutlucellCharset = 'default' | 'turkish' | 'unicode';

/** The İYS recipient type of commercial messages: individuals or merchants. */
export type SmsMutlucellIysRecipientType = 'BIREYSEL' | 'TACIR';

/**
 * The options of a Mutlucell connection: the user name and the password (or the API key) of the
 * account, sent as attributes of every XML request.
 */
export interface SmsMutlucellOptions extends SmsOptions {
  /** `ka`: the user name of the account. */
  readonly username: string;
  /** `pwd`: the password of the account, or its API key when one was created. */
  readonly password: string;
  /**
   * `charset`: the character set of every text; chosen from the text when missing (none, so
   * `default`, for GSM-7; `turkish` when only Turkish letters are outside it; else `unicode`).
   */
  readonly charset?: SmsMutlucellCharset | undefined;
  /**
   * `brandCode`: the İYS brand code of the account; set for commercial messages, which Mutlucell
   * checks against the İYS consents.
   */
  readonly iysBrandCode?: string | undefined;
  /** The İYS recipient type of commercial messages; `BIREYSEL` (Mutlucell's default) when missing. */
  readonly iysRecipientType?: SmsMutlucellIysRecipientType | undefined;
  /** The address of the gateway; `https://smsgw.mutlucell.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Mutlucell connection, `SMS_MUTLUCELL_*`, read only when a connection uses it
 * (`.configure(SMS_MUTLUCELL_CONFIG)`).
 */
@Config(SMS_MUTLUCELL_CONFIG, { prefix: 'SMS_MUTLUCELL', onDemand: true })
export class SmsMutlucellConfig implements SmsMutlucellOptions {
  /** `SMS_MUTLUCELL_USERNAME`: the user name. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_MUTLUCELL_PASSWORD`: the password, or the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_MUTLUCELL_CHARSET`: `default`, `turkish` or `unicode`; chosen from the text when missing. */
  @Field("'default' | 'turkish' | 'unicode' | undefined")
  charset: SmsMutlucellCharset | undefined;
  /** `SMS_MUTLUCELL_IYS_BRAND_CODE`: the İYS brand code, for commercial messages. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  iysBrandCode: string | undefined;
  /** `SMS_MUTLUCELL_IYS_RECIPIENT_TYPE`: `BIREYSEL` or `TACIR`; `BIREYSEL` when missing. */
  @Field("'BIREYSEL' | 'TACIR' | undefined")
  iysRecipientType: SmsMutlucellIysRecipientType | undefined;
  /** `SMS_MUTLUCELL_BASE_URL`: the address of the gateway; `https://smsgw.mutlucell.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_MUTLUCELL_FROM`: the sender (originator) of the messages that give none. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_MUTLUCELL_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_MUTLUCELL_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_MUTLUCELL_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
