import { ErrorDef, GatewayTimeoutError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The provider did not answer in time (`callTimeoutMs`), or refused the message for now; sending
 * again later may help (504). The message may still have been sent. The connection stays up.
 */
@ErrorDef(FQN, {
  message: 'SMS connection {{connection}} did not answer in time ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsTimeoutError extends GatewayTimeoutError {}
