import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import { azureCredentials, type AzureCredentialsOptions } from '@leyyo/cloud-azure';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsAcsConfig`, its token in `.configure(...)`. */
export const SMS_ACS_CONFIG = FQN.of('SmsAcsConfig');

/** The version of the SMS API when the options give none: its latest GA. */
export const SMS_ACS_API_VERSION = '2026-01-23';

/** The scope of the Entra ID token of Azure Communication Services. */
export const SMS_ACS_SCOPE = 'https://communication.azure.com/.default';

/** The most recipients of one request (`smsRecipients`). */
export const SMS_ACS_MAX_RECIPIENTS = 100;

/** The longest text of one request (`message`), in characters. */
export const SMS_ACS_MAX_TEXT = 2048;

/**
 * The options of an Azure Communication Services SMS connection: the connection string of the
 * resource (its access key, HMAC-SHA256), or its endpoint with an Entra ID identity of
 * `@leyyo/cloud-azure` (a client secret or certificate, a workload or managed identity;
 * `DefaultAzureCredential` without one) that has a role on the resource.
 */
export interface SmsAcsOptions extends SmsOptions, AzureCredentialsOptions {
  /**
   * The connection string of the Communication Services resource,
   * `endpoint=https://<resource>.communication.azure.com/;accesskey=<key>`; without it, `endpoint`
   * and Entra ID.
   */
  readonly connectionString?: string | undefined;
  /** The endpoint of the resource, `https://<resource>.communication.azure.com`, with Entra ID. */
  readonly endpoint?: string | undefined;
  /** The version of the SMS API; `2026-01-23` when missing. */
  readonly apiVersion?: string | undefined;
  /** `enableDeliveryReport`: ACS publishes a delivery report of every message to Event Grid. */
  readonly isDeliveryReportEnabled?: boolean | undefined;
  /**
   * `deliveryReportTimeoutInSeconds`: how long ACS waits for a delivery report before it reports a
   * timeout, 60 to 43,200 seconds; ACS's default when missing.
   */
  readonly deliveryReportTimeoutS?: number | undefined;
  /**
   * The secret of the address Event Grid posts the delivery reports to: the query parameter
   * `secret` of the webhook endpoint of the event subscription, checked by `report` (Event Grid
   * signs no event).
   */
  readonly reportSecret?: string | undefined;
}

/**
 * The config of an Azure Communication Services SMS connection, `SMS_ACS_*`, read only when a
 * connection uses it (`.configure(SMS_ACS_CONFIG)`). The Entra ID fields come from
 * `@leyyo/cloud-azure` (`SMS_ACS_TENANT_ID`, `_CLIENT_ID`, `_CLIENT_SECRET`,
 * `_CLIENT_CERTIFICATE_PATH`, `_CLIENT_CERTIFICATE_PASSWORD`, `_FEDERATED_TOKEN_FILE`,
 * `_MANAGED_IDENTITY_CLIENT_ID`, `_AUTHORITY_HOST`).
 */
@Config(SMS_ACS_CONFIG, { prefix: 'SMS_ACS', onDemand: true })
export class SmsAcsConfig extends azureCredentials.fieldsOf(Object) implements SmsAcsOptions {
  /** `SMS_ACS_CONNECTION_STRING`: the connection string of the resource (its access key). */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  connectionString: string | undefined;
  /** `SMS_ACS_ENDPOINT`: the endpoint of the resource, with Entra ID. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  endpoint: string | undefined;
  /** `SMS_ACS_API_VERSION`: the version of the SMS API; `2026-01-23` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  apiVersion: string | undefined;
  /** `SMS_ACS_IS_DELIVERY_REPORT_ENABLED`: whether ACS publishes delivery reports to Event Grid. */
  @Field('boolean | undefined')
  isDeliveryReportEnabled: boolean | undefined;
  /** `SMS_ACS_DELIVERY_REPORT_TIMEOUT_S`: how long ACS waits for a delivery report, 60 to 43,200 s. */
  @Field('leyyo.core.Integer | undefined')
  deliveryReportTimeoutS: number | undefined;
  /** `SMS_ACS_REPORT_SECRET`: the secret of the address of the delivery reports. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  reportSecret: string | undefined;
  /** `SMS_ACS_FROM`: the sender of the messages that give none (a number or sender id of the resource). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_ACS_CONNECT_TIMEOUT_MS`: how long the first Entra ID token may take at connect; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  connectTimeoutMs: number | undefined;
  /** `SMS_ACS_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_ACS_EAGER`: the connection opens at start; off when missing (it opens on its first send).
   * `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_ACS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
