import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsVerifyOptions } from '@leyyo/sms/verify';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsVerifySinchConfig`, its token in `.configure(...)`. */
export const SMS_VERIFY_SINCH_CONFIG = FQN.of('SmsVerifySinchConfig');

/** The address of Sinch's Verification API when the options give none. */
export const SMS_VERIFY_SINCH_BASE_URL = 'https://verification.api.sinch.com';

/**
 * How a connection authenticates: `signed`, an application signed request (HMAC-SHA256 of every
 * request, Sinch's advice for production), or `basic`, Basic authentication of the application
 * key and secret (Sinch's advice for prototyping only).
 */
export type SmsVerifySinchAuth = 'signed' | 'basic';

/**
 * The options of a Sinch Verification connection: the key and the secret of a Verification
 * application of the Sinch dashboard, and how they authenticate. The length of the code, its
 * lifetime and the SMS texts are settings of the application at Sinch, not options here.
 */
export interface SmsVerifySinchOptions extends SmsVerifyOptions {
  /** The application key of the Verification application. */
  readonly applicationKey: string;
  /** The application secret, base64 as the dashboard shows it. */
  readonly applicationSecret: string;
  /** How the connection authenticates; `signed` when missing. */
  readonly auth?: SmsVerifySinchAuth | undefined;
  /**
   * The address of the API; `https://verification.api.sinch.com` when missing (a proxy, a test
   * server).
   */
  readonly baseUrl?: string | undefined;
  /**
   * `emailOptions.templateName`: the Mailgun template an e-mail code is sent with (it holds
   * `{{CODE}}`); with it the connection offers the `email` channel.
   */
  readonly emailTemplate?: string | undefined;
  /**
   * `emailOptions.from`: the sender of an e-mail code, for an application with its own Mailgun
   * account; Sinch refuses it for one on Sinch's Mailgun account.
   */
  readonly emailFrom?: string | undefined;
}

/**
 * The config of a Sinch Verification connection, `SMS_VERIFY_SINCH_*`, read only when a
 * connection uses it (`.configure(SMS_VERIFY_SINCH_CONFIG)`). The driver uses no SDK, so there
 * are no aliases.
 */
@Config(SMS_VERIFY_SINCH_CONFIG, { prefix: 'SMS_VERIFY_SINCH', onDemand: true })
export class SmsVerifySinchConfig implements SmsVerifySinchOptions {
  /** `SMS_VERIFY_SINCH_APPLICATION_KEY`: the application key of the Verification application. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  applicationKey!: string;
  /** `SMS_VERIFY_SINCH_APPLICATION_SECRET`: the application secret, base64. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  applicationSecret!: string;
  /** `SMS_VERIFY_SINCH_AUTH`: `signed` or `basic`; `signed` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  auth: SmsVerifySinchAuth | undefined;
  /**
   * `SMS_VERIFY_SINCH_BASE_URL`: the address of the API; `https://verification.api.sinch.com`
   * when missing.
   */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_VERIFY_SINCH_EMAIL_TEMPLATE`: the Mailgun template of an e-mail code. */
  @Field('leyyo.core.PlainText | undefined')
  emailTemplate: string | undefined;
  /** `SMS_VERIFY_SINCH_EMAIL_FROM`: the sender of an e-mail code (an own Mailgun account). */
  @Field('leyyo.core.PlainText | undefined')
  emailFrom: string | undefined;
  /**
   * `SMS_VERIFY_SINCH_CALL_TIMEOUT_MS`: how long one call may take; 1 minute when missing, `0`
   * for no limit.
   */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_VERIFY_SINCH_EAGER`: the connection opens at start; off when missing (it opens on its
   * first call). `SMS_VERIFY_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_VERIFY_SINCH_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
