import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import type { SmsVonageSignatureMethod } from '../sms-vonage-signature-method.ts';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsVonageConfig`, its token in `.configure(...)`. */
export const SMS_VONAGE_CONFIG = FQN.of('SmsVonageConfig');

/** The address of Vonage's SMS API when the options give none. */
export const SMS_VONAGE_BASE_URL = 'https://rest.nexmo.com';

/**
 * The options of a Vonage connection: the API key of the account with its API secret (Basic
 * authentication) or its signature secret (signed requests), and the optional fields of the SMS
 * API. A connection needs one of the two secrets.
 */
export interface SmsVonageOptions extends SmsOptions {
  /** The API key of the account (8 characters), the user of Basic authentication. */
  readonly apiKey: string;
  /**
   * The API secret of the account, the password of Basic authentication; not needed, and never
   * sent, when `signatureSecret` is given.
   */
  readonly apiSecret?: string | undefined;
  /**
   * The signature secret of the account (the dashboard's API settings). With it every send is
   * signed (`api_key`, `timestamp`, `sig` in the form; no `Authorization` header, no API secret)
   * and the `sig` of every delivery receipt is verified.
   */
  readonly signatureSecret?: string | undefined;
  /**
   * The signature method the dashboard of the account is set to; `md5hash` (Vonage's default)
   * when missing. Used only with `signatureSecret`.
   */
  readonly signatureMethod?: SmsVonageSignatureMethod | undefined;
  /** `callback`: the address Vonage posts the delivery receipts to, over the dashboard's one. */
  readonly callback?: string | undefined;
  /** `status-report-req`: whether Vonage sends delivery receipts; Vonage's default is `true`. */
  readonly statusReportReq?: boolean | undefined;
  /** `message-class`: the data coding scheme of the messages, 0 (flash) to 3. */
  readonly messageClass?: number | undefined;
  /** `account-ref`: the sub-account the messages are billed to (enabled by Vonage's support). */
  readonly accountRef?: string | undefined;
  /** `entity-id`: the regulatory entity id of some countries (India's DLT). */
  readonly entityId?: string | undefined;
  /** `content-id`: the regulatory content (template) id of some countries (India's DLT). */
  readonly contentId?: string | undefined;
  /** The address of the API; `https://rest.nexmo.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
  /**
   * The secret of the address the provider posts the delivery reports to: the query parameter
   * `secret` of that address, checked by `report`; for an account whose receipts Vonage does not
   * sign. With `signatureSecret` too, both are checked.
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of a Vonage connection, `SMS_VONAGE_*`, read only when a connection uses it
 * (`.configure(SMS_VONAGE_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_VONAGE_CONFIG, { prefix: 'SMS_VONAGE', onDemand: true })
export class SmsVonageConfig implements SmsVonageOptions {
  /** `SMS_VONAGE_API_KEY`: the API key of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  apiKey!: string;
  /** `SMS_VONAGE_API_SECRET`: the API secret of the account; not needed with a signature secret. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiSecret: string | undefined;
  /** `SMS_VONAGE_SIGNATURE_SECRET`: the signature secret of the account; signs every send. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  signatureSecret: string | undefined;
  /** `SMS_VONAGE_SIGNATURE_METHOD`: the signature method of the account; `md5hash` when missing. */
  @Field('leyyo.sms.vonage.SmsVonageSignatureMethod | undefined')
  signatureMethod: SmsVonageSignatureMethod | undefined;
  /** `SMS_VONAGE_CALLBACK`: the address of the delivery receipts. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  callback: string | undefined;
  /** `SMS_VONAGE_STATUS_REPORT_REQ`: whether Vonage sends delivery receipts. */
  @Field('boolean | undefined')
  statusReportReq: boolean | undefined;
  /** `SMS_VONAGE_MESSAGE_CLASS`: the data coding scheme, 0 to 3. */
  @Field('leyyo.core.Integer | undefined')
  messageClass: number | undefined;
  /** `SMS_VONAGE_ACCOUNT_REF`: the sub-account the messages are billed to. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  accountRef: string | undefined;
  /** `SMS_VONAGE_ENTITY_ID`: the regulatory entity id (India's DLT). */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  entityId: string | undefined;
  /** `SMS_VONAGE_CONTENT_ID`: the regulatory content id (India's DLT). */
  @Field('leyyo.core.PlainText | undefined')
  contentId: string | undefined;
  /** `SMS_VONAGE_BASE_URL`: the address of the API; `https://rest.nexmo.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_VONAGE_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_VONAGE_FROM`: the sender of the messages that give none (a Vonage number, a sender id). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_VONAGE_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_VONAGE_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_VONAGE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
