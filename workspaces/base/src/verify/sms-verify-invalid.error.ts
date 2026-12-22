import { ErrorDef, BadRequestError } from '@leyyo/core';
import { FQN } from '../namespace.ts';

/**
 * The request itself is wrong, found before anything is sent (400). `field` names the part:
 * `to`, `channel`, `locale`, `verification-id`, `code`. A driver also refuses so what its provider
 * cannot take.
 */
@ErrorDef(FQN, {
  message: 'Verification request for {{connection}} is invalid ({{field}})',
})
export class SmsVerifyInvalidError extends BadRequestError {}
