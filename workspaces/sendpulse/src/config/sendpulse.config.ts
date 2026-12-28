import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { SmsOptions } from '@leyyo/sms';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsSendpulseConfig`, its token in `.configure(...)`. */
export const SMS_SENDPULSE_CONFIG = FQN.of('SmsSendpulseConfig');

/** The address of SendPulse's API when the options give none. */
export const SMS_SENDPULSE_BASE_URL = 'https://api.sendpulse.com';

/**
 * How the messages of a country go: `national`, or `international`, which a country that wants
 * registered senders needs for a sender that is not.
 */
export type SmsSendpulseRoute = 'national' | 'international';

/** The options of a SendPulse connection: the OAuth 2.0 client credentials of the account. */
export interface SmsSendpulseOptions extends SmsOptions {
  /** The client ID of the account ("Settings > API > Client credentials"). */
  readonly clientId: string;
  /** The client secret of the account. */
  readonly clientSecret: string;
  /**
   * `route`: the route of each country, by its ISO 3166-1 alpha-2 code
   * (`{ UA: 'national', BY: 'international' }`); SendPulse's own choice when missing.
   */
  readonly route?: Readonly<Record<string, SmsSendpulseRoute>> | undefined;
  /**
   * The address of the API and of its token endpoint (`/oauth/access_token`);
   * `https://api.sendpulse.com` when missing (a proxy, a test).
   */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a SendPulse connection, `SMS_SENDPULSE_*`, read only when a connection uses it
 * (`.configure(SMS_SENDPULSE_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(SMS_SENDPULSE_CONFIG, { prefix: 'SMS_SENDPULSE', onDemand: true })
export class SmsSendpulseConfig implements SmsSendpulseOptions {
  /** `SMS_SENDPULSE_CLIENT_ID`: the client ID of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  clientId!: string;
  /** `SMS_SENDPULSE_CLIENT_SECRET`: the client secret of the account. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  clientSecret!: string;
  /** `SMS_SENDPULSE_ROUTE`: the route of each country, `UA=national;BY=international`. */
  @Field("Record<leyyo.core.PlainText, 'national' | 'international'> | undefined")
  route: Record<string, SmsSendpulseRoute> | undefined;
  /** `SMS_SENDPULSE_BASE_URL`: the address of the API; `https://api.sendpulse.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `SMS_SENDPULSE_FROM`: the sender of the messages that give none (at most 11 characters); SendPulse needs one. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `SMS_SENDPULSE_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `SMS_SENDPULSE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `SMS_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `SMS_SENDPULSE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
