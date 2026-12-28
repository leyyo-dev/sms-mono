import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmsfactorConfig`, its token in `.configure(...)`. */
export const SMS_SMSFACTOR_CONFIG = FQN.of('SmsSmsfactorConfig');

/** The address of SMSFactor's API when the options give none. */
export const SMS_SMSFACTOR_BASE_URL = 'https://api.smsfactor.com';

/**
 * The kind of the messages (`pushtype`): `alert` (transactional, sent at any hour) or `marketing`
 * (promotional: only 8am to 8pm, Monday to Saturday, with a STOP mention).
 */
export type SmsSmsfactorPushType = 'alert' | 'marketing';

/**
 * The options of an SMSFactor connection: an API token of the account, sent as
 * `Authorization: Bearer <token>`.
 */
export interface SmsSmsfactorOptions extends SmsOptions {
  /** An API token of the account (Developers, API tokens, in the web interface). */
  readonly token: string;
  /** `pushtype`: `alert` or `marketing` for every message; SMSFactor's default when missing. */
  readonly pushType?: SmsSmsfactorPushType | undefined;
  /** The address of the API; `https://api.smsfactor.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an SMSFactor connection, `SMS_SMSFACTOR_*`, read only when a connection uses it
 * (`.configure(SMS_SMSFACTOR_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SMSFACTOR_CONFIG, { prefix: 'SMS_SMSFACTOR', onDemand: true })
export class SmsSmsfactorConfig implements SmsSmsfactorOptions {
  /** `SMS_SMSFACTOR_TOKEN`: an API token of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  token!: string;
  /** `SMS_SMSFACTOR_PUSH_TYPE`: `alert` or `marketing`; SMSFactor's default when missing. */
  @Field("'alert' | 'marketing' | undefined")
  pushType: SmsSmsfactorPushType | undefined;
  /** `SMS_SMSFACTOR_BASE_URL`: the address of the API; `https://api.smsfactor.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSFACTOR_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSFACTOR_FROM`: the sender of the messages that give none (a sender name); SMSFactor's number when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SMSFACTOR_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSFACTOR_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSFACTOR_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
