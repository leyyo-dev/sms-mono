import { ErrorDef, GatewayTimeoutError } from '@leyyo/core';

/**
 * The provider did not answer in time (`callTimeoutMs`), or refused the message for now; sending
 * again later may help (504). The message may still have been sent. The connection stays up.
 */
@ErrorDef({
  message: 'SMS connection {{connection}} did not answer in time ({{op}})',
  fqn: 'leyyo.sms.SmsTimeoutError',
})
export class SmsTimeoutError extends GatewayTimeoutError {}
