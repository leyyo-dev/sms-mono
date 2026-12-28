import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsCpsmsConfig`, its token in `.configure(...)`. */
export const SMS_CPSMS_CONFIG = FQN.of('SmsCpsmsConfig');

/** The address of CPSMS.dk's API when the options give none. */
export const SMS_CPSMS_BASE_URL = 'https://api.cpsms.dk';

/**
 * The options of a CPSMS.dk connection: the username of the account and an API key, made under
 * "INDSTILLINGER -> API", sent as Basic of every call.
 */
export interface SmsCpsmsOptions extends SmsOptions {
  /** The CPSMS.dk username of the account, the user of Basic. */
  readonly username: string;
  /** The API key of the account, the password of Basic. */
  readonly apiKey: string;
  /**
   * `dlr_url`: the address CPSMS.dk calls with the delivery reports of every message, with
   * `?secret=<reportSecret>` in it; the driver appends the id of the send. No reports when missing.
   */
  readonly callbackUrl?: string | undefined;
  /** The address of the API; `https://api.cpsms.dk` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the callback address: the query parameter `secret` of that address, checked by
   * `report` (CPSMS.dk signs no delivery report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a CPSMS.dk connection, `SMS_CPSMS_*`, read only when a connection uses it
 * (`.configure(SMS_CPSMS_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_CPSMS_CONFIG, { prefix: 'SMS_CPSMS', onDemand: true })
export class SmsCpsmsConfig implements SmsCpsmsOptions {
  /** `SMS_CPSMS_USERNAME`: the username of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_CPSMS_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_CPSMS_CALLBACK_URL`: where CPSMS.dk sends the delivery reports, with `?secret=`. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_CPSMS_BASE_URL`: the address of the API; `https://api.cpsms.dk` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_CPSMS_FROM`: the sender of the messages that give none; the account's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_CPSMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_CPSMS_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_CPSMS_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_CPSMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
