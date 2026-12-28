import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSevenConfig`, its token in `.configure(...)`. */
export const SMS_SEVEN_CONFIG = FQN.of('SmsSevenConfig');

/** The address of seven.io's gateway when the options give none. */
export const SMS_SEVEN_BASE_URL = 'https://gateway.seven.io';

/**
 * The options of a seven.io (formerly Sms77) connection: an API key of the account
 * (`X-Api-Key`), made under Developer > API keys of the dashboard, and the signing key of the
 * account for the webhooks.
 */
export interface SmsSevenOptions extends SmsOptions {
  /** The API key of the account; sent as `X-Api-Key`. */
  readonly apiKey: string;
  /**
   * The address of the API: `https://gateway.seven.io` when missing; a proxy or a test. The
   * driver calls `<baseUrl>/api/sms` and `<baseUrl>/api/balance`.
   */
  readonly baseUrl?: string | undefined;
  /**
   * The signing key of the account (Developer > Settings of the dashboard), with which seven.io
   * signs every webhook; `report` checks the signature with it.
   */
  readonly signingKey?: string | undefined;
  /**
   * The address of the webhook as it was given to seven.io, which signs it; the address of the
   * notification when missing (then it must be absolute and the same as seven.io called).
   */
  readonly reportUrl?: string | undefined;
}

/**
 * The config of a seven.io connection, `SMS_SEVEN_*`, read only when a connection uses it
 * (`.configure(SMS_SEVEN_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SEVEN_CONFIG, { prefix: 'SMS_SEVEN', onDemand: true })
export class SmsSevenConfig implements SmsSevenOptions {
  /** `SMS_SEVEN_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_SEVEN_BASE_URL`: the address of the API; `https://gateway.seven.io` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SEVEN_SIGNING_KEY`: the signing key of the account, for the webhooks. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  signingKey: string | undefined;
  /** `SMS_SEVEN_REPORT_URL`: the address of the webhook as it was given to seven.io. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  reportUrl: string | undefined;
  /** `SMS_SEVEN_FROM`: the sender of the messages that give none; the account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SEVEN_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SEVEN_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SEVEN_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
