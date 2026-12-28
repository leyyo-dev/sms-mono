import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `SmsVerifyConfig`. */
export const SMS_VERIFY_CONFIG = FQN.of('SmsVerifyConfig');

/**
 * The settings of every verification connection of the process, `SMS_VERIFY_*`. It wins over the
 * same key of a connection's own config (`SMS_VERIFY_TWILIO_EAGER`) and over its
 * `.configure(...)`.
 */
@Config(SMS_VERIFY_CONFIG, { prefix: 'SMS_VERIFY' })
export class SmsVerifyConfig {
  /**
   * `SMS_VERIFY_EAGER`: every verification connection opens at start; when unset each
   * connection's own `eager` decides (off by default: it opens on its first call).
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
