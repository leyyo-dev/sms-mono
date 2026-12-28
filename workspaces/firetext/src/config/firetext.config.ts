import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsFiretextConfig`, its token in `.configure(...)`. */
export const SMS_FIRETEXT_CONFIG = FQN.of('SmsFiretextConfig');

/** The address of FireText's API when the options give none. */
export const SMS_FIRETEXT_BASE_URL = 'https://www.firetext.co.uk/api';

/**
 * The options of a FireText connection: the API key of the account ("Settings > API"), sent as
 * `apiKey` in the form body of every call, never in the address.
 */
export interface SmsFiretextOptions extends SmsOptions {
  /** The API key of the account, sent as `apiKey` in the form body. */
  readonly apiKey: string;
  /** `subaccount`: the id of the sub-account the messages go through; the main account when missing. */
  readonly subaccount?: string | undefined;
  /**
   * `receipt`: where FireText posts the delivery receipts of every message, with the secret in its
   * query (`?secret=<reportSecret>`); the address of the account's API settings when missing.
   */
  readonly receiptUrl?: string | undefined;
  /** The address of the API; `https://www.firetext.co.uk/api` when missing (a proxy, a test). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address FireText posts the delivery receipts to: the query parameter
   * `secret` of that address, checked by `report` (FireText signs no receipt).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a FireText connection, `SMS_FIRETEXT_*`, read only when a connection uses it
 * (`.configure(SMS_FIRETEXT_CONFIG)`).
 */
@Config(SMS_FIRETEXT_CONFIG, { prefix: 'SMS_FIRETEXT', onDemand: true })
export class SmsFiretextConfig implements SmsFiretextOptions {
  /** `SMS_FIRETEXT_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `SMS_FIRETEXT_SUBACCOUNT`: the id of the sub-account; the main account when missing. */
  @Field('leyyo.core.PlainText | undefined')
  subaccount: string | undefined;
  /** `SMS_FIRETEXT_RECEIPT_URL`: where the delivery receipts go, its secret in the query; the account's address when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  receiptUrl: string | undefined;
  /** `SMS_FIRETEXT_BASE_URL`: the address of the API; `https://www.firetext.co.uk/api` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_FIRETEXT_FROM`: the sender of the messages that give none; FireText needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_FIRETEXT_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_FIRETEXT_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_FIRETEXT_REPORT_SECRET`: the secret of the address of the delivery receipts. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_FIRETEXT_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
