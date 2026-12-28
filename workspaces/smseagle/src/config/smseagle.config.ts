import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSmseagleConfig`, its token in `.configure(...)`. */
export const SMS_SMSEAGLE_CONFIG = FQN.of('SmsSmseagleConfig');

/**
 * The options of an SMSEagle connection: the address of the device in the own network and an API v2
 * key made on it. A device sends from its SIM card, so `from` is refused.
 */
export interface SmsSmseagleOptions extends SmsOptions {
  /**
   * The address of the device (`https://sms-gateway.velo.example`), without `/api/v2`. There is no
   * default: every device has its own. Plain `http` off loopback needs `insecure`.
   */
  readonly baseUrl: string;
  /** An API v2 key of the device, sent as the header `access-token`. */
  readonly accessToken: string;
  /** `modem_no`: the modem that sends, 1 to 8, on a device with several; the device's choice when missing. */
  readonly modemNo?: number | undefined;
  /** `priority`: 0 to 9, a higher one is queued earlier; the device's default when missing. */
  readonly priority?: number | undefined;
  /**
   * The "API key of your service" of the webhook rule, which the device sends as `apikey`; checked
   * by `report` (the device signs no webhook).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an SMSEagle connection, `SMS_SMSEAGLE_*`, read only when a connection uses it
 * (`.configure(SMS_SMSEAGLE_CONFIG)`).
 */
@Config(SMS_SMSEAGLE_CONFIG, { prefix: 'SMS_SMSEAGLE', onDemand: true })
export class SmsSmseagleConfig implements SmsSmseagleOptions {
  /** `SMS_SMSEAGLE_BASE_URL`: the address of the device, without `/api/v2`. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  baseUrl!: string;
  /** `SMS_SMSEAGLE_ACCESS_TOKEN`: an API v2 key of the device. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  accessToken!: string;
  /** `SMS_SMSEAGLE_MODEM_NO`: the modem that sends, 1 to 8; the device's choice when missing. */
  @Field('leyyo.core.Integer | undefined')
  modemNo: number | undefined;
  /** `SMS_SMSEAGLE_PRIORITY`: 0 to 9, a higher one is queued earlier; the device's default when missing. */
  @Field('leyyo.core.Integer | undefined')
  priority: number | undefined;
  /** `SMS_SMSEAGLE_REPORT_SECRET`: the "API key of your service" of the webhook rule. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SMSEAGLE_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SMSEAGLE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SMSEAGLE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
