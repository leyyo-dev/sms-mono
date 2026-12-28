import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsTwilioConfig`, its token in `.configure(...)`. */
export const SMS_TWILIO_CONFIG = FQN.of('SmsTwilioConfig');

/** The address of Twilio's API when the options give none. */
export const SMS_TWILIO_BASE_URL = 'https://api.twilio.com';

/**
 * The options of a Twilio connection: the account, and its Auth Token or an API key (Twilio's
 * advice for production) for Basic authentication.
 */
export interface SmsTwilioOptions extends SmsOptions {
  /** The Account SID (`AC...`), the account of the URL. */
  readonly accountSid: string;
  /** The Auth Token of the account; not needed with an API key. */
  readonly authToken?: string | undefined;
  /** The SID of an API key (`SK...`), the user of Basic authentication instead of the account. */
  readonly apiKeySid?: string | undefined;
  /** The secret of the API key. */
  readonly apiKeySecret?: string | undefined;
  /**
   * The Messaging Service (`MG...`) that sends the messages without a `from`; scheduled messages
   * (`sendAt`) need one.
   */
  readonly messagingServiceSid?: string | undefined;
  /** `StatusCallback`: the address Twilio posts the status of every message to. */
  readonly statusCallback?: string | undefined;
  /** `SmartEncoded`: Twilio replaces Unicode characters that look like GSM-7 ones. */
  readonly smartEncoded?: boolean | undefined;
  /** The address of the API; `https://api.twilio.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Twilio connection, `SMS_TWILIO_*`, read only when a connection uses it
 * (`.configure(SMS_TWILIO_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_TWILIO_CONFIG, { prefix: 'SMS_TWILIO', onDemand: true })
export class SmsTwilioConfig implements SmsTwilioOptions {
  /** `SMS_TWILIO_ACCOUNT_SID`: the Account SID. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  accountSid!: string;
  /** `SMS_TWILIO_AUTH_TOKEN`: the Auth Token; not needed with an API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  authToken: string | undefined;
  /** `SMS_TWILIO_API_KEY_SID`: the SID of an API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  apiKeySid: string | undefined;
  /** `SMS_TWILIO_API_KEY_SECRET`: the secret of the API key. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKeySecret: string | undefined;
  /** `SMS_TWILIO_MESSAGING_SERVICE_SID`: the Messaging Service of the messages without a `from`. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  messagingServiceSid: string | undefined;
  /** `SMS_TWILIO_STATUS_CALLBACK`: the address of the status callbacks. */
  @Field('leyyo.core.PlainText | undefined')
  statusCallback: string | undefined;
  /** `SMS_TWILIO_SMART_ENCODED`: whether Twilio replaces look-alike Unicode characters. */
  @Field('boolean | undefined')
  smartEncoded: boolean | undefined;
  /** `SMS_TWILIO_BASE_URL`: the address of the API; `https://api.twilio.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_TWILIO_FROM`: the sender of the messages that give none (a Twilio number, a sender id). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_TWILIO_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_TWILIO_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_TWILIO_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
