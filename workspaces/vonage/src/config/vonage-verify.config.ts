import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsVerifyOptions } from '@leyyo/sms/verify';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsVerifyVonageConfig`, its token in `.configure(...)`. */
export const SMS_VERIFY_VONAGE_CONFIG = FQN.of('SmsVerifyVonageConfig');

/** The address of Vonage's Verify API when the options give none. */
export const SMS_VERIFY_VONAGE_BASE_URL = 'https://api.nexmo.com';

/**
 * The options of a Vonage verification connection: the API key and secret of the account (Basic
 * authentication), the brand of the messages, and the optional fields of a Verify v2 request.
 */
export interface SmsVerifyVonageOptions extends SmsVerifyOptions {
  /** The API key of the account, the user of Basic authentication. */
  readonly apiKey: string;
  /** The API secret of the account, the password of Basic authentication. */
  readonly apiSecret: string;
  /**
   * `brand`: who sends the code, written into the message (1 to 18 characters, none of
   * `/ { } : $`).
   */
  readonly brand: string;
  /** `code_length`: the digits of a code, 4 to 10; Vonage's default (4) when missing. */
  readonly codeLength?: number | undefined;
  /**
   * `channel_timeout`: how long Vonage waits for the code before the verification ends, in
   * milliseconds, sent in whole seconds: 15 seconds to 15 minutes; Vonage's default (3 minutes)
   * when missing.
   */
  readonly channelTimeoutMs?: number | undefined;
  /** `template_id`: a custom template of the account; it works for the `sms` channel only. */
  readonly templateId?: string | undefined;
  /**
   * `from` of an `sms` step: the sender id (up to 11 letters and digits) or number (E.164, with
   * or without `+`); the brand when missing.
   */
  readonly from?: string | undefined;
  /** `from` of an `email` step: the address the code is sent from. */
  readonly emailFrom?: string | undefined;
  /** `entity_id` of an `sms` step: the PEID of India's carriers. */
  readonly entityId?: string | undefined;
  /** `content_id` of an `sms` step: the template id of India's carriers. */
  readonly contentId?: string | undefined;
  /** The address of the API; `https://api.nexmo.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Vonage verification connection, `SMS_VERIFY_VONAGE_*`, read only when a
 * connection uses it (`.configure(SMS_VERIFY_VONAGE_CONFIG)`).
 */
@Config(SMS_VERIFY_VONAGE_CONFIG, { prefix: 'SMS_VERIFY_VONAGE', onDemand: true })
export class SmsVerifyVonageConfig implements SmsVerifyVonageOptions {
  /** `SMS_VERIFY_VONAGE_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  apiKey!: string;
  /** `SMS_VERIFY_VONAGE_API_SECRET`: the API secret of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiSecret!: string;
  /** `SMS_VERIFY_VONAGE_BRAND`: who sends the code, written into the message. */
  @Field('leyyo.core.PlainText')
  brand!: string;
  /** `SMS_VERIFY_VONAGE_CODE_LENGTH`: the digits of a code, 4 to 10. */
  @Field('leyyo.core.Integer | undefined')
  codeLength: number | undefined;
  /** `SMS_VERIFY_VONAGE_CHANNEL_TIMEOUT_MS`: how long Vonage waits for the code, 15,000 to 900,000. */
  @Field('leyyo.core.Integer | undefined')
  channelTimeoutMs: number | undefined;
  /** `SMS_VERIFY_VONAGE_TEMPLATE_ID`: a custom template of the account (`sms` only). */
  @Field('leyyo.core.PlainText | undefined')
  templateId: string | undefined;
  /** `SMS_VERIFY_VONAGE_FROM`: the sender of an SMS code; the brand when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_VERIFY_VONAGE_EMAIL_FROM`: the address an e-mail code is sent from. */
  @Field('leyyo.core.PlainText | undefined')
  emailFrom: string | undefined;
  /** `SMS_VERIFY_VONAGE_ENTITY_ID`: the PEID of India's carriers. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  entityId: string | undefined;
  /** `SMS_VERIFY_VONAGE_CONTENT_ID`: the template id of India's carriers. */
  @Field('leyyo.core.PlainText | undefined')
  contentId: string | undefined;
  /** `SMS_VERIFY_VONAGE_BASE_URL`: the address of the API; `https://api.nexmo.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /**
   * `SMS_VERIFY_VONAGE_CALL_TIMEOUT_MS`: how long one call may take; 1 minute when missing, `0`
   * for no limit.
   */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_VERIFY_VONAGE_EAGER`: the connection opens at start; off when missing (it opens on its
   * first call). `SMS_VERIFY_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_VERIFY_VONAGE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
