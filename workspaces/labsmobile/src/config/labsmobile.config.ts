import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsLabsmobileConfig`, its token in `.configure(...)`. */
export const SMS_LABSMOBILE_CONFIG = FQN.of('SmsLabsmobileConfig');

/** The address of LabsMobile's API when the options give none. */
export const SMS_LABSMOBILE_BASE_URL = 'https://api.labsmobile.com';

/**
 * The options of a LabsMobile connection: the username (the registration e-mail address) and an
 * API token of the account, sent as Basic authentication.
 */
export interface SmsLabsmobileOptions extends SmsOptions {
  /** The username of the account, its registration e-mail address: the user of Basic. */
  readonly username: string;
  /** An API token of the account ("API Settings"): the password of Basic. */
  readonly apiToken: string;
  /**
   * `ackurl`: the address LabsMobile calls with the delivery reports of every message, with
   * `?secret=<reportSecret>` in it; the address of the account's API Settings when missing.
   */
  readonly callbackUrl?: string | undefined;
  /** The address of the API; `https://api.labsmobile.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address LabsMobile calls with the delivery reports: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a LabsMobile connection, `SMS_LABSMOBILE_*`, read only when a connection uses it
 * (`.configure(SMS_LABSMOBILE_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_LABSMOBILE_CONFIG, { prefix: 'SMS_LABSMOBILE', onDemand: true })
export class SmsLabsmobileConfig implements SmsLabsmobileOptions {
  /** `SMS_LABSMOBILE_USERNAME`: the username of the account, its registration e-mail address. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_LABSMOBILE_API_TOKEN`: an API token of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiToken!: string;
  /**
   * `SMS_LABSMOBILE_CALLBACK_URL`: where LabsMobile sends the delivery reports, with its
   * `?secret=`; the account's when missing.
   */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_LABSMOBILE_BASE_URL`: the address of the API; `https://api.labsmobile.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_LABSMOBILE_FROM`: the sender of the messages that give none; the account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_LABSMOBILE_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_LABSMOBILE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_LABSMOBILE_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_LABSMOBILE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
