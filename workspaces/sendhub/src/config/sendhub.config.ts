import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSendhubConfig`, its token in `.configure(...)`. */
export const SMS_SENDHUB_CONFIG = FQN.of('SmsSendhubConfig');

/** The address of SendHub's API when the options give none. */
export const SMS_SENDHUB_BASE_URL = 'https://api.sendhub.com';

/**
 * The options of a SendHub connection: the username and the API key of a SendHub line, both on the
 * "My Settings" page, sent as Basic of every call. The messages go from the number of that line, so
 * a `from` is refused.
 */
export interface SmsSendhubOptions extends SmsOptions {
  /** The username of the SendHub line, the user of Basic. */
  readonly username: string;
  /** The API key of the SendHub line, the password of Basic. */
  readonly apiKey: string;
  /** The address of the API; `https://api.sendhub.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a SendHub connection, `SMS_SENDHUB_*`, read only when a connection uses it
 * (`.configure(SMS_SENDHUB_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SENDHUB_CONFIG, { prefix: 'SMS_SENDHUB', onDemand: true })
export class SmsSendhubConfig implements SmsSendhubOptions {
  /** `SMS_SENDHUB_USERNAME`: the username of the line. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  username!: string;
  /** `SMS_SENDHUB_API_KEY`: the API key of the line. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_SENDHUB_BASE_URL`: the address of the API; `https://api.sendhub.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SENDHUB_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SENDHUB_EAGER`: the connection opens at start; off when missing (it opens on its
   * first send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SENDHUB_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
