import { Config, Field } from '@leyyo/core';

/** The FQN of `SmsConfig`. */
export const SMS_CONFIG = 'leyyo.sms.SmsConfig';

/**
 * The settings of every SMS connection of the process, `SMS_*`: operations force the open at
 * start without code. It wins over the same key of a connection's own config (`SMS_TWILIO_EAGER`)
 * and over its `.configure(...)`.
 */
@Config(SMS_CONFIG, { prefix: 'SMS' })
export class SmsConfig {
  /**
   * `SMS_EAGER`: every SMS connection opens at start; when unset each connection's own `eager`
   * decides (off by default: a connection opens on its first send).
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
