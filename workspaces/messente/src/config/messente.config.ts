import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsMessenteConfig`, its token in `.configure(...)`. */
export const SMS_MESSENTE_CONFIG = FQN.of('SmsMessenteConfig');

/** The address of Messente's API when the options give none. */
export const SMS_MESSENTE_BASE_URL = 'https://api.messente.com';

/**
 * The options of a Messente connection: the username and password of an HTTP API key for Basic
 * authentication, and the optional fields of the Omnichannel API.
 */
export interface SmsMessenteOptions extends SmsOptions {
  /** The username of the API key, the user of Basic authentication. */
  readonly username: string;
  /**
   * The password of the API key, the password of Basic authentication; it also keys the
   * `X-Messente-Signature` of the delivery reports.
   */
  readonly password: string;
  /** `dlr_url`: the address Messente posts the delivery reports of every message to. */
  readonly dlrUrl?: string | undefined;
  /** `text_store`: how Messente keeps the text: `plaintext` (its default), `sha256`, `nostore`. */
  readonly textStore?: string | undefined;
  /** `priority`: `low`, `regular` or `high`; Messente's default when missing. */
  readonly priority?: string | undefined;
  /** The address of the API; `https://api.messente.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Messente connection, `SMS_MESSENTE_*`, read only when a connection uses it
 * (`.configure(SMS_MESSENTE_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_MESSENTE_CONFIG, { prefix: 'SMS_MESSENTE', onDemand: true })
export class SmsMessenteConfig implements SmsMessenteOptions {
  /** `SMS_MESSENTE_USERNAME`: the username of the API key. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_MESSENTE_PASSWORD`: the password of the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  password!: string;
  /** `SMS_MESSENTE_DLR_URL`: the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  dlrUrl: string | undefined;
  /** `SMS_MESSENTE_TEXT_STORE`: `plaintext`, `sha256` or `nostore`. */
  @Field('leyyo.core.PlainText | undefined')
  textStore: string | undefined;
  /** `SMS_MESSENTE_PRIORITY`: `low`, `regular` or `high`. */
  @Field('leyyo.core.PlainText | undefined')
  priority: string | undefined;
  /** `SMS_MESSENTE_BASE_URL`: the address of the API; `https://api.messente.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_MESSENTE_FROM`: the sender of the messages that give none (a sender name, a number). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_MESSENTE_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_MESSENTE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_MESSENTE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
