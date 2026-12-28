import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsOctopushConfig`, its token in `.configure(...)`. */
export const SMS_OCTOPUSH_CONFIG = FQN.of('SmsOctopushConfig');

/** The address of Octopush's API when the options give none. */
export const SMS_OCTOPUSH_BASE_URL = 'https://api.octopush.com';

/**
 * The purpose of the campaigns (`purpose`): `alert` (transactional) or `wholesale` (marketing,
 * which in France needs the mention `STOP au 30101` in the text, error 121 without it).
 */
export type SmsOctopushPurpose = 'alert' | 'wholesale';

/** The product of the campaigns (`type`): `sms_premium` or `sms_low_cost`. */
export type SmsOctopushType = 'sms_premium' | 'sms_low_cost';

/**
 * The options of an Octopush connection: the API login (the e-mail address of the account) and the
 * API key, both shown under "API & integrations" of the account and sent as the headers
 * `api-login` and `api-key` of every call.
 */
export interface SmsOctopushOptions extends SmsOptions {
  /** The API login of the account, sent as the header `api-login`. */
  readonly login: string;
  /** The API key of the account, sent as the header `api-key`. */
  readonly apiKey: string;
  /** `purpose`: `alert` or `wholesale` for every campaign; Octopush's default when missing. */
  readonly purpose?: SmsOctopushPurpose | undefined;
  /** `type`: `sms_premium` or `sms_low_cost` for every campaign; premium when missing. */
  readonly smsType?: SmsOctopushType | undefined;
  /** The address of the API; `https://api.octopush.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address Octopush posts the delivery receipts to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no callback).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an Octopush connection, `SMS_OCTOPUSH_*`, read only when a connection uses it
 * (`.configure(SMS_OCTOPUSH_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_OCTOPUSH_CONFIG, { prefix: 'SMS_OCTOPUSH', onDemand: true })
export class SmsOctopushConfig implements SmsOctopushOptions {
  /** `SMS_OCTOPUSH_LOGIN`: the API login of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  login!: string;
  /** `SMS_OCTOPUSH_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_OCTOPUSH_PURPOSE`: `alert` or `wholesale`; Octopush's default when missing. */
  @Field("'alert' | 'wholesale' | undefined")
  purpose: SmsOctopushPurpose | undefined;
  /** `SMS_OCTOPUSH_SMS_TYPE`: `sms_premium` or `sms_low_cost`; premium when missing. */
  @Field("'sms_premium' | 'sms_low_cost' | undefined")
  smsType: SmsOctopushType | undefined;
  /** `SMS_OCTOPUSH_BASE_URL`: the address of the API; `https://api.octopush.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_OCTOPUSH_FROM`: the sender of the messages that give none (3 to 11 letters and digits, if the account may set one); the account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_OCTOPUSH_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_OCTOPUSH_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_OCTOPUSH_REPORT_SECRET`: the secret of the address of the delivery receipts. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_OCTOPUSH_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
