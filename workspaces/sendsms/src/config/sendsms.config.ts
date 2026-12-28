import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSendsmsConfig`, its token in `.configure(...)`. */
export const SMS_SENDSMS_CONFIG = FQN.of('SmsSendsmsConfig');

/** The address of the sendSMS Hub API when the options give none. */
export const SMS_SENDSMS_BASE_URL = 'https://app.sendsms.ro';

/** The options of a SendSMS connection: an API key of sendSMS Hub, sent as Bearer. */
export interface SmsSendsmsOptions extends SmsOptions {
  /**
   * The API key (`ss_live_...`; `ss_test_...` for the sandbox, which sends nothing), with the
   * right to send SMS (`messages:sms:send`).
   */
  readonly apiKey: string;
  /** The signing secret of the webhook endpoint (`whsec_...`), which `report` checks with. */
  readonly reportSecret?: string | undefined;
  /** The address of the API; `https://app.sendsms.ro` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a SendSMS connection, `SMS_SENDSMS_*`, read only when a connection uses it
 * (`.configure(SMS_SENDSMS_CONFIG)`).
 */
@Config(SMS_SENDSMS_CONFIG, { prefix: 'SMS_SENDSMS', onDemand: true })
export class SmsSendsmsConfig implements SmsSendsmsOptions {
  /** `SMS_SENDSMS_API_KEY`: the API key of sendSMS Hub. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_SENDSMS_REPORT_SECRET`: the signing secret of the webhook endpoint (`whsec_...`). */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_SENDSMS_BASE_URL`: the address of the API; `https://app.sendsms.ro` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SENDSMS_FROM`: the approved sender of the messages that give none (`1898`). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SENDSMS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SENDSMS_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SENDSMS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
