import { ErrorDef, BadRequestError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from '../internal-params.ts';

/**
 * The request itself is wrong, found before anything is sent (400). `field` names the part:
 * `to`, `channel`, `locale`, `verification-id`, `code`. A driver also refuses so what its provider
 * cannot take.
 */
@ErrorDef(FQN, {
  message: 'Verification connection {{connection}} was given an invalid request ({{field}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsVerifyInvalidError extends BadRequestError {}
