import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsVerifyOptions } from '@leyyo/sms/verify';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsVerifyTwilioConfig`, its token in `.configure(...)`. */
export const SMS_VERIFY_TWILIO_CONFIG = FQN.of('SmsVerifyTwilioConfig');

/** The address of Twilio's Verify API when the options give none. */
export const SMS_VERIFY_TWILIO_BASE_URL = 'https://verify.twilio.com';

/**
 * The options of a Twilio Verify connection: the Verify Service, and an API key (Twilio's advice
 * for production) or the account with its Auth Token for Basic authentication. The length of the
 * code, its lifetime and the texts are the Service's own settings at Twilio, not options here.
 */
export interface SmsVerifyTwilioOptions extends SmsVerifyOptions {
  /** The SID of the Verify Service (`VA...`), a part of the address of every call. */
  readonly serviceSid: string;
  /** The Account SID (`AC...`), the user of Basic authentication; not needed with an API key. */
  readonly accountSid?: string | undefined;
  /** The Auth Token of the account, the password with `accountSid`. */
  readonly authToken?: string | undefined;
  /** The SID of an API key (`SK...`), the user of Basic authentication instead of the account. */
  readonly apiKeySid?: string | undefined;
  /** The secret of the API key. */
  readonly apiKeySecret?: string | undefined;
  /** The address of the API; `https://verify.twilio.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Twilio Verify connection, `SMS_VERIFY_TWILIO_*`, read only when a connection
 * uses it (`.configure(SMS_VERIFY_TWILIO_CONFIG)`). The driver uses no SDK, so there are no
 * aliases.
 */
@Config(SMS_VERIFY_TWILIO_CONFIG, { prefix: 'SMS_VERIFY_TWILIO', onDemand: true })
export class SmsVerifyTwilioConfig implements SmsVerifyTwilioOptions {
  /** `SMS_VERIFY_TWILIO_SERVICE_SID`: the SID of the Verify Service. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  serviceSid!: string;
  /** `SMS_VERIFY_TWILIO_ACCOUNT_SID`: the Account SID; not needed with an API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  accountSid: string | undefined;
  /** `SMS_VERIFY_TWILIO_AUTH_TOKEN`: the Auth Token of the account. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  authToken: string | undefined;
  /** `SMS_VERIFY_TWILIO_API_KEY_SID`: the SID of an API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  apiKeySid: string | undefined;
  /** `SMS_VERIFY_TWILIO_API_KEY_SECRET`: the secret of the API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKeySecret: string | undefined;
  /** `SMS_VERIFY_TWILIO_BASE_URL`: the address of the API; `https://verify.twilio.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /**
   * `SMS_VERIFY_TWILIO_CALL_TIMEOUT_MS`: how long one call may take; 1 minute when missing, `0`
   * for no limit.
   */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_VERIFY_TWILIO_EAGER`: the connection opens at start; off when missing (it opens on its
   * first call). `SMS_VERIFY_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_VERIFY_TWILIO_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
