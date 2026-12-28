import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsVerifyOptions } from '@leyyo/sms/verify';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsVerifyInfobipConfig`, its token in `.configure(...)`. */
export const SMS_VERIFY_INFOBIP_CONFIG = FQN.of('SmsVerifyInfobipConfig');

/**
 * The options of an Infobip verification connection: the account's own base URL, an API key
 * (`App <key>`) or the username and password of a user (Basic), and the 2FA application and
 * message templates made beforehand in Infobip's portal or with its API.
 */
export interface SmsVerifyInfobipOptions extends SmsVerifyOptions {
  /** The base URL of the account (`https://xxxxx.api.infobip.com`), shown in the web interface. */
  readonly baseUrl: string;
  /**
   * An API key of the account, sent as `Authorization: App <key>`; instead of `username` and
   * `password`.
   */
  readonly apiKey?: string | undefined;
  /** The username of an Infobip user, the user of Basic authentication; instead of `apiKey`. */
  readonly username?: string | undefined;
  /** The password of the user. */
  readonly password?: string | undefined;
  /**
   * `applicationId`: the 2FA application the codes belong to; it holds how long a code lives,
   * how many tries it takes and the limits.
   */
  readonly applicationId: string;
  /**
   * `messageId`: the message template of the application (the text with the `{{pin}}`
   * placeholder, the length and kind of the code) that an SMS code is sent with.
   */
  readonly messageId: string;
  /** The message template a voice code is read from; `messageId` when missing. */
  readonly voiceMessageId?: string | undefined;
  /**
   * The e-mail message template of the application; with it the connection offers the `email`
   * channel.
   */
  readonly emailMessageId?: string | undefined;
  /** `from` of an SMS code: the sender id, over the `senderId` of the template. */
  readonly from?: string | undefined;
  /** `from` of an e-mail code: the sender, over the `from` of the template. */
  readonly emailFrom?: string | undefined;
  /**
   * `ncNeeded` of an SMS code: whether Infobip looks the number up (Number Lookup) before it
   * sends; Infobip's default (`true`) when missing.
   */
  readonly shouldLookUp?: boolean | undefined;
}

/**
 * The config of an Infobip verification connection, `SMS_VERIFY_INFOBIP_*`, read only when a
 * connection uses it (`.configure(SMS_VERIFY_INFOBIP_CONFIG)`).
 */
@Config(SMS_VERIFY_INFOBIP_CONFIG, { prefix: 'SMS_VERIFY_INFOBIP', onDemand: true })
export class SmsVerifyInfobipConfig implements SmsVerifyInfobipOptions {
  /** `SMS_VERIFY_INFOBIP_BASE_URL`: the base URL of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  baseUrl!: string;
  /** `SMS_VERIFY_INFOBIP_API_KEY`: an API key of the account; instead of the username and password. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKey: string | undefined;
  /** `SMS_VERIFY_INFOBIP_USERNAME`: the username of the Infobip user; instead of the API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  username: string | undefined;
  /** `SMS_VERIFY_INFOBIP_PASSWORD`: the password of the user. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  password: string | undefined;
  /** `SMS_VERIFY_INFOBIP_APPLICATION_ID`: the 2FA application the codes belong to. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  applicationId!: string;
  /** `SMS_VERIFY_INFOBIP_MESSAGE_ID`: the message template of an SMS code. */
  @Field('leyyo.core.PlainText')
  messageId!: string;
  /** `SMS_VERIFY_INFOBIP_VOICE_MESSAGE_ID`: the message template of a voice code; the SMS one when missing. */
  @Field('leyyo.core.PlainText | undefined')
  voiceMessageId: string | undefined;
  /** `SMS_VERIFY_INFOBIP_EMAIL_MESSAGE_ID`: the e-mail message template; turns the `email` channel on. */
  @Field('leyyo.core.PlainText | undefined')
  emailMessageId: string | undefined;
  /** `SMS_VERIFY_INFOBIP_FROM`: the sender id of an SMS code; the template's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_VERIFY_INFOBIP_EMAIL_FROM`: the sender of an e-mail code; the template's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  emailFrom: string | undefined;
  /** `SMS_VERIFY_INFOBIP_SHOULD_LOOK_UP`: whether Infobip looks the number up before an SMS code. */
  @Field('boolean | undefined')
  shouldLookUp: boolean | undefined;
  /**
   * `SMS_VERIFY_INFOBIP_CALL_TIMEOUT_MS`: how long one call may take; 1 minute when missing, `0`
   * for no limit.
   */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_VERIFY_INFOBIP_EAGER`: the connection opens at start; off when missing (it opens on its
   * first call). `SMS_VERIFY_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_VERIFY_INFOBIP_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
