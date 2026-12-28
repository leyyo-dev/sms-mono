import { ErrorDef, GatewayTimeoutError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from '../internal-params.ts';

/**
 * The provider did not answer within `callTimeoutMs` (504); a code may still have been sent.
 */
@ErrorDef(FQN, {
  message: 'Verification connection {{connection}} did not answer in time ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsVerifyTimeoutError extends GatewayTimeoutError {}
