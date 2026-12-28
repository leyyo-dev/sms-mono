import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsTaqnyatConfig`, its token in `.configure(...)`. */
export const SMS_TAQNYAT_CONFIG = FQN.of('SmsTaqnyatConfig');

/** The address of Taqnyat's API when the options give none. */
export const SMS_TAQNYAT_BASE_URL = 'https://api.taqnyat.sa';

/**
 * The options of a Taqnyat connection: the bearer token of an application of the account (made
 * under "Developer", "Application" of the portal, with the SMS service), sent in `Authorization`.
 */
export interface SmsTaqnyatOptions extends SmsOptions {
  /** The bearer token of the application, sent as `Authorization: Bearer <token>`. */
  readonly token: string;
  /** The address of the API; `https://api.taqnyat.sa` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Taqnyat connection, `SMS_TAQNYAT_*`, read only when a connection uses it
 * (`.configure(SMS_TAQNYAT_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_TAQNYAT_CONFIG, { prefix: 'SMS_TAQNYAT', onDemand: true })
export class SmsTaqnyatConfig implements SmsTaqnyatOptions {
  /** `SMS_TAQNYAT_TOKEN`: the bearer token of an application of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  token!: string;
  /** `SMS_TAQNYAT_BASE_URL`: the address of the API; `https://api.taqnyat.sa` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_TAQNYAT_FROM`: the sender name of the messages that give none, as the account shows it (case sensitive); Taqnyat needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_TAQNYAT_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_TAQNYAT_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_TAQNYAT_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
