import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsEsmsConfig`, its token in `.configure(...)`. */
export const SMS_ESMS_CONFIG = FQN.of('SmsEsmsConfig');

/** The address of eSMS's API when the options give none. */
export const SMS_ESMS_BASE_URL = 'https://rest.esms.vn';

/**
 * The options of an eSMS connection: the API key and the secret key of the account, both sent in
 * the JSON body of every call, and the optional fields of the send.
 */
export interface SmsEsmsOptions extends SmsOptions {
  /** `ApiKey`: the API key of the account. */
  readonly apiKey: string;
  /** `SecretKey`: the secret key of the account. */
  readonly secretKey: string;
  /**
   * `CallbackUrl`: the address eSMS calls (`GET`) with the status of every message; no status
   * callback when missing.
   */
  readonly callbackUrl?: string | undefined;
  /**
   * `Sandbox`: eSMS checks the request but neither sends nor charges the message; off when
   * missing.
   */
  readonly sandbox?: boolean | undefined;
  /** The address of the API; `https://rest.esms.vn` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the callback address: the query parameter `secret` of that address, checked by
   * `report` (eSMS signs no callback).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an eSMS connection, `SMS_ESMS_*`, read only when a connection uses it
 * (`.configure(SMS_ESMS_CONFIG)`).
 */
@Config(SMS_ESMS_CONFIG, { prefix: 'SMS_ESMS', onDemand: true })
export class SmsEsmsConfig implements SmsEsmsOptions {
  /** `SMS_ESMS_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  apiKey!: string;
  /** `SMS_ESMS_SECRET_KEY`: the secret key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  secretKey!: string;
  /** `SMS_ESMS_CALLBACK_URL`: where eSMS sends the status of every message; none when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callbackUrl: string | undefined;
  /** `SMS_ESMS_SANDBOX`: check the requests without sending or charging them. */
  @Field('boolean | undefined')
  sandbox: boolean | undefined;
  /** `SMS_ESMS_BASE_URL`: the address of the API; `https://rest.esms.vn` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_ESMS_FROM`: the brand name of the messages that give none; required by eSMS. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_ESMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_ESMS_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_ESMS_REPORT_SECRET`: the secret of the callback address. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_ESMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
