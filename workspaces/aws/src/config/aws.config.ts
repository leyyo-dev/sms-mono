import { Config, Field, Sealed, Secret } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';

/** The FQN of `SmsAwsConfig`, its token in `.configure(...)`. */
export const SMS_AWS_CONFIG = 'leyyo.sms.aws.SmsAwsConfig';

/**
 * The options of an AWS End User Messaging SMS connection: the region, the credentials (the SDK's
 * default credential chain without them) and what every message is sent with. Opening makes no
 * call (a sending-only IAM policy may allow nothing else); `connectTimeoutMs` limits the connect
 * of every request.
 */
export interface SmsAwsOptions extends SmsOptions {
  /** The AWS region of the account (`eu-west-1`); the SDK's own lookup (`AWS_REGION`) when missing. */
  readonly region?: string | undefined;
  /** The access key; the SDK's default credential chain (environment, profile, role) when missing. */
  readonly accessKeyId?: string | undefined;
  /** The secret of the access key; required with `accessKeyId`. */
  readonly secretAccessKey?: string | undefined;
  /** The session token of temporary credentials. */
  readonly sessionToken?: string | undefined;
  /** The address of the API instead of the region's (a VPC endpoint, a test server). */
  readonly endpoint?: string | undefined;
  /**
   * `OriginationIdentity` of the messages without a `from` (neither the message's nor the
   * connection's): a phone number, a sender id, a pool, by id or ARN (`pool-...`,
   * `arn:aws:sms-voice:...`). AWS picks one of the account when neither is given.
   */
  readonly originationIdentity?: string | undefined;
  /** `MessageType`: `TRANSACTIONAL` (time-sensitive) or `PROMOTIONAL`; the account's default when missing. */
  readonly messageType?: 'TRANSACTIONAL' | 'PROMOTIONAL' | undefined;
  /** `ConfigurationSetName`: the configuration set (its name or ARN) of every message (event destinations). */
  readonly configurationSetName?: string | undefined;
  /** `MaxPrice`: the most a message may cost, in US dollars (`0.05`); AWS refuses a dearer one. */
  readonly maxPrice?: string | undefined;
  /** `Keyword`: the program name of a registered US short code. */
  readonly keyword?: string | undefined;
  /** `ProtectConfigurationId`: the protect configuration of every message. */
  readonly protectConfigurationId?: string | undefined;
  /** `DryRun`: AWS checks the messages but sends none (not charged). */
  readonly isDryRun?: boolean | undefined;
}

/**
 * The config of an AWS End User Messaging SMS connection, `SMS_AWS_*`, read only when a connection
 * uses it (`.configure(SMS_AWS_CONFIG)`). Without keys the SDK's credential chain reads `AWS_*`
 * itself.
 */
@Config(SMS_AWS_CONFIG, { prefix: 'SMS_AWS', onDemand: true })
export class SmsAwsConfig implements SmsAwsOptions {
  /** `SMS_AWS_REGION`: the AWS region; the SDK's own lookup when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() region: string | undefined;
  /** `SMS_AWS_ACCESS_KEY_ID`: the access key; the default credential chain when missing. */
  @Field('leyyo.core.PlainText | undefined') @Secret() @Sealed() accessKeyId: string | undefined;
  /** `SMS_AWS_SECRET_ACCESS_KEY`: the secret of the access key. */
  @Field('leyyo.core.PlainText | undefined') @Secret() @Sealed() secretAccessKey:
    string | undefined;
  /** `SMS_AWS_SESSION_TOKEN`: the session token of temporary credentials. */
  @Field('leyyo.core.PlainText | undefined') @Secret() @Sealed() sessionToken: string | undefined;
  /** `SMS_AWS_ENDPOINT`: the address of the API instead of the region's. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() endpoint: string | undefined;
  /** `SMS_AWS_ORIGINATION_IDENTITY`: the sender (number, sender id, pool; id or ARN) without a `from`. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() originationIdentity: string | undefined;
  /** `SMS_AWS_MESSAGE_TYPE`: `TRANSACTIONAL` or `PROMOTIONAL`. */
  @Field("'TRANSACTIONAL' | 'PROMOTIONAL' | undefined") messageType:
    'TRANSACTIONAL' | 'PROMOTIONAL' | undefined;
  /** `SMS_AWS_CONFIGURATION_SET_NAME`: the configuration set of every message. */
  @Field('leyyo.core.PlainText | undefined') configurationSetName: string | undefined;
  /** `SMS_AWS_MAX_PRICE`: the most a message may cost, in US dollars. */
  @Field('leyyo.core.PlainText | undefined') maxPrice: string | undefined;
  /** `SMS_AWS_KEYWORD`: the program name of a registered US short code. */
  @Field('leyyo.core.PlainText | undefined') keyword: string | undefined;
  /** `SMS_AWS_PROTECT_CONFIGURATION_ID`: the protect configuration of every message. */
  @Field('leyyo.core.PlainText | undefined') protectConfigurationId: string | undefined;
  /** `SMS_AWS_IS_DRY_RUN`: AWS checks the messages but sends none. */
  @Field('boolean | undefined') isDryRun: boolean | undefined;
  /** `SMS_AWS_FROM`: the sender of the messages that give none (a number or sender id of the account). */
  @Field('leyyo.core.PlainText | undefined') from: string | undefined;
  /** `SMS_AWS_CONNECT_TIMEOUT_MS`: how long the connect of a request may take; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined') connectTimeoutMs: number | undefined;
  /** `SMS_AWS_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined') callTimeoutMs: number | undefined;
}
