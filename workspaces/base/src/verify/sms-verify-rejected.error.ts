import { ErrorDef, UnprocessableContentError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from '../internal-params.ts';

/**
 * The provider refused the verification (422): a number it cannot reach or will not serve, a
 * blocked destination, a channel the service lacks. `reason` carries the provider's code.
 */
@ErrorDef(FQN, {
  message:
    'Verification connection {{connection}} was refused the verification by the provider ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsVerifyRejectedError extends UnprocessableContentError {}
