import { ErrorDef, ServiceUnavailableError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from '../internal-params.ts';

/**
 * The verification provider cannot be reached, or the connection is not open (503): the only
 * error that marks an optional verification connection down.
 */
@ErrorDef(FQN, {
  message: 'Verification connection {{connection}} is unavailable ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsVerifyUnavailableError extends ServiceUnavailableError {}
