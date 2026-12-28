import { ErrorDef, TooManyRequestsError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from '../internal-params.ts';

/**
 * The provider refused the call for a limit (429): too many codes to one number, too many
 * checks of one verification, a rate or a balance. The connection stays up.
 */
@ErrorDef(FQN, {
  message: 'Verification connection {{connection}} reached a limit of the provider ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsVerifyQuotaError extends TooManyRequestsError {}
