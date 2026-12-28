import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import type { TokenProvider } from '@leyyo/http';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsYandexConfig`, its token in `.configure(...)`. */
export const SMS_YANDEX_CONFIG = FQN.of('SmsYandexConfig');

/** The address of Cloud Notification Service when the options give none. */
export const SMS_YANDEX_BASE_URL = 'https://notifications.yandexcloud.net';

/** The region a static access key is signed for when the options give none. */
export const SMS_YANDEX_REGION = 'ru-central1';

/**
 * The options of a Yandex Cloud Notification Service connection. It authenticates one way: an IAM
 * token (`tokenProvider` in code, or the fixed `iamToken`), sent as `Authorization: Bearer`, or
 * the static access key of a service account (`accessKeyId` and `secretAccessKey`), with which
 * every request is signed (AWS Signature V4).
 */
export interface SmsYandexOptions extends SmsOptions {
  /**
   * Gives the IAM token of every call; it caches and refreshes the token itself (an IAM token
   * lives 12 hours at most). In code only, never in the config.
   */
  readonly tokenProvider?: TokenProvider | undefined;
  /**
   * A fixed IAM token. It runs out within 12 hours, so it serves a test or a short job; a
   * service gives `tokenProvider` or the static access key.
   */
  readonly iamToken?: string | undefined;
  /** The ID of the static access key of a service account. */
  readonly accessKeyId?: string | undefined;
  /** The secret key of the static access key. */
  readonly secretAccessKey?: string | undefined;
  /** The region the static access key is signed for; `ru-central1` when missing. */
  readonly region?: string | undefined;
  /**
   * `AWS.SNS.SMS.SMSType` of every message: `Promotional` or `Transactional` (operation-related
   * messages, such as one-time passwords); Yandex takes `Promotional` when missing.
   */
  readonly smsType?: 'Promotional' | 'Transactional' | undefined;
  /**
   * The address of the API; `https://notifications.yandexcloud.net` when missing (a proxy, a
   * test).
   */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Yandex Cloud Notification Service connection, `SMS_YANDEX_*`, read only when a
 * connection uses it (`.configure(SMS_YANDEX_CONFIG)`). The driver uses no SDK, so there are no
 * aliases. A `tokenProvider` is given in code.
 */
@Config(SMS_YANDEX_CONFIG, { prefix: 'SMS_YANDEX', onDemand: true })
export class SmsYandexConfig implements SmsYandexOptions {
  /** `SMS_YANDEX_IAM_TOKEN`: a fixed IAM token (12 hours at most). */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  iamToken: string | undefined;
  /** `SMS_YANDEX_ACCESS_KEY_ID`: the ID of the static access key of a service account. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  accessKeyId: string | undefined;
  /** `SMS_YANDEX_SECRET_ACCESS_KEY`: the secret key of the static access key. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  secretAccessKey: string | undefined;
  /** `SMS_YANDEX_REGION`: the region the static access key is signed for; `ru-central1` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  region: string | undefined;
  /** `SMS_YANDEX_SMS_TYPE`: `Promotional` or `Transactional`. */
  @Field("'Promotional' | 'Transactional' | undefined")
  smsType: 'Promotional' | 'Transactional' | undefined;
  /**
   * `SMS_YANDEX_BASE_URL`: the address of the API; `https://notifications.yandexcloud.net` when
   * missing.
   */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_YANDEX_FROM`: the sender of the messages that give none (a registered sender name). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /**
   * `SMS_YANDEX_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no
   * limit.
   */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_YANDEX_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_YANDEX_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
