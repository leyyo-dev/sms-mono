import { ErrorDef, GatewayTimeoutError } from '@leyyo/core';
import { FQN } from '../namespace.ts';

/**
 * The provider did not answer within `callTimeoutMs` (504); a code may still have been sent.
 */
@ErrorDef(FQN, {
  message: 'Verification connection {{connection}} did not answer in time ({{op}})',
})
export class SmsVerifyTimeoutError extends GatewayTimeoutError {}
