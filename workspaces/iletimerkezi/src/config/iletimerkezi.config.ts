import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsIletimerkeziConfig`, its token in `.configure(...)`. */
export const SMS_ILETIMERKEZI_CONFIG = FQN.of('SmsIletimerkeziConfig');

/** The address of iletiMerkezi's API when the options give none. */
export const SMS_ILETIMERKEZI_BASE_URL = 'https://api.iletimerkezi.com';

/** The İYS list of a commercial message (`iysList`): individuals or merchants. */
export type SmsIletimerkeziIysList = 'BIREYSEL' | 'TACIR';

/**
 * The options of an iletiMerkezi connection: the API key and the API hash of the panel, both sent
 * in the body of every call.
 */
export interface SmsIletimerkeziOptions extends SmsOptions {
  /** The API key (Settings > Security > API Access of the panel). */
  readonly apiKey: string;
  /** The API hash the panel gives with the key; it is not computed. */
  readonly apiHash: string;
  /**
   * `iys`: whether the messages are commercial, so iletiMerkezi checks the İYS consent of every
   * recipient and drops those without it; `false` (`"0"`) for informational messages.
   */
  readonly isCommercial?: boolean | undefined;
  /** `iysList`: the İYS list of commercial messages; required when `isCommercial` is set. */
  readonly iysList?: SmsIletimerkeziIysList | undefined;
  /** The address of the API; `https://api.iletimerkezi.com` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report` (the provider signs no report).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an iletiMerkezi connection, `SMS_ILETIMERKEZI_*`, read only when a connection uses
 * it (`.configure(SMS_ILETIMERKEZI_CONFIG)`).
 */
@Config(SMS_ILETIMERKEZI_CONFIG, { prefix: 'SMS_ILETIMERKEZI', onDemand: true })
export class SmsIletimerkeziConfig implements SmsIletimerkeziOptions {
  /** `SMS_ILETIMERKEZI_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  apiKey!: string;
  /** `SMS_ILETIMERKEZI_API_HASH`: the API hash. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiHash!: string;
  /** `SMS_ILETIMERKEZI_IS_COMMERCIAL`: whether the messages are commercial (İYS checked). */
  @Field('boolean | undefined')
  isCommercial: boolean | undefined;
  /** `SMS_ILETIMERKEZI_IYS_LIST`: `BIREYSEL` or `TACIR`, for commercial messages. */
  @Field("'BIREYSEL' | 'TACIR' | undefined")
  iysList: SmsIletimerkeziIysList | undefined;
  /** `SMS_ILETIMERKEZI_BASE_URL`: the address of the API; `https://api.iletimerkezi.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_ILETIMERKEZI_FROM`: the sender of the messages that give none (an approved sender id). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_ILETIMERKEZI_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_ILETIMERKEZI_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_ILETIMERKEZI_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_ILETIMERKEZI_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
