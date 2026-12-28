import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmsmessengerConfig`, its token in `.configure(...)`. */
export const SMS_SMSMESSENGER_CONFIG = FQN.of('SmsSmsmessengerConfig');

/** The address of the SMSMessenger REST API when the options give none. */
export const SMS_SMSMESSENGER_BASE_URL = 'https://sms1.smsmessenger.co.za/app/api/rest/v1';

/**
 * The options of an SMSMessenger connection: the e-mail address of the account and its API token,
 * sent as the headers `email` and `token`. The API takes no sender, so `from` is not used.
 */
export interface SmsSmsmessengerOptions extends SmsOptions {
  /** The e-mail address of the account, sent as the header `email`. */
  readonly email: string;
  /** The API token of the "Developer settings" page, sent as the header `token`. */
  readonly apiToken: string;
  /** `campaign`: the campaign every message is counted under; none when missing. */
  readonly campaign?: string | undefined;
  /** The secret key of the "Developer settings" page, which `report` checks with. */
  readonly reportSecret?: string | undefined;
  /**
   * The address of the API with its path; `https://sms1.smsmessenger.co.za/app/api/rest/v1` when
   * missing (a proxy, a test).
   */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of an SMSMessenger connection, `SMS_SMSMESSENGER_*`, read only when a connection uses
 * it (`.configure(SMS_SMSMESSENGER_CONFIG)`).
 */
@Config(SMS_SMSMESSENGER_CONFIG, { prefix: 'SMS_SMSMESSENGER', onDemand: true })
export class SmsSmsmessengerConfig implements SmsSmsmessengerOptions {
  /** `SMS_SMSMESSENGER_EMAIL`: the e-mail address of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  email!: string;
  /** `SMS_SMSMESSENGER_API_TOKEN`: the API token of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiToken!: string;
  /** `SMS_SMSMESSENGER_CAMPAIGN`: the campaign every message is counted under. */
  @Field('leyyo.core.PlainText | undefined')
  campaign: string | undefined;
  /** `SMS_SMSMESSENGER_REPORT_SECRET`: the secret key the delivery reports are signed with. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSMESSENGER_BASE_URL`: the address of the API; the provider's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SMSMESSENGER_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSMESSENGER_EAGER`: the connection opens at start; off when missing (it opens on its
   * first send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSMESSENGER_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
