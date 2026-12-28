import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsMobildevConfig`, its token in `.configure(...)`. */
export const SMS_MOBILDEV_CONFIG = FQN.of('SmsMobildevConfig');

/** The address of Mobildev's XML API when the options give none. */
export const SMS_MOBILDEV_BASE_URL = 'https://xmlapi.mobildev.com';

/** The address of Mobildev's test API, which simulates the sending. */
export const SMS_MOBILDEV_TEST_URL = 'https://test-xmlapi.mobildev.com';

/** The character set of the texts (`Encoding`): `0` GSM-7, `1` with Turkish letters or Unicode. */
export type SmsMobildevEncoding = '0' | '1';

/** The İYS recipient type of commercial messages: individuals or merchants. */
export type SmsMobildevIysRecipientType = 'BIREYSEL' | 'TACIR';

/**
 * The options of a Mobildev connection: the user name and password of the account (its API key
 * and secret in Mobildev's panel), sent as elements of every XML request.
 */
export interface SmsMobildevOptions extends SmsOptions {
  /** `UserName`: the user name of the account. */
  readonly username: string;
  /** `PassWord`: the password of the account. */
  readonly password: string;
  /**
   * `Encoding`: the character set of every text; chosen from the text when missing (`0` for
   * GSM-7, else `1`).
   */
  readonly encoding?: SmsMobildevEncoding | undefined;
  /** `MessageType` `C`: the messages are commercial, checked against the İYS consents. */
  readonly isCommercial?: boolean | undefined;
  /** `RecipientType`: `BIREYSEL` (`B`) or `TACIR` (`T`); required with `isCommercial`. */
  readonly iysRecipientType?: SmsMobildevIysRecipientType | undefined;
  /** The address of the API; `https://xmlapi.mobildev.com` when missing (the test API, a proxy). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Mobildev connection, `SMS_MOBILDEV_*`, read only when a connection uses it
 * (`.configure(SMS_MOBILDEV_CONFIG)`).
 */
@Config(SMS_MOBILDEV_CONFIG, { prefix: 'SMS_MOBILDEV', onDemand: true })
export class SmsMobildevConfig implements SmsMobildevOptions {
  /** `SMS_MOBILDEV_USERNAME`: the user name. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_MOBILDEV_PASSWORD`: the password. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_MOBILDEV_ENCODING`: `0` or `1`; chosen from the text when missing. */
  @Field("'0' | '1' | undefined")
  encoding: SmsMobildevEncoding | undefined;
  /** `SMS_MOBILDEV_IS_COMMERCIAL`: whether the messages are commercial. */
  @Field('boolean | undefined')
  isCommercial: boolean | undefined;
  /** `SMS_MOBILDEV_IYS_RECIPIENT_TYPE`: `BIREYSEL` or `TACIR`, for commercial messages. */
  @Field("'BIREYSEL' | 'TACIR' | undefined")
  iysRecipientType: SmsMobildevIysRecipientType | undefined;
  /** `SMS_MOBILDEV_BASE_URL`: the address of the API; `https://xmlapi.mobildev.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_MOBILDEV_FROM`: the sender (originator) of the messages that give none. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_MOBILDEV_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_MOBILDEV_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_MOBILDEV_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
