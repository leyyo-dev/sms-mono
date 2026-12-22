import { ErrorDef, NotFoundError } from '@leyyo/core';
import { FQN } from '../namespace.ts';

/**
 * The provider knows no verification of this id (404): it was never started here, or the provider
 * forgot it once it was approved, expired or used up.
 */
@ErrorDef(FQN, {
  message: 'Verification connection {{connection}} knows no such verification ({{op}})',
})
export class SmsVerifyNotFoundError extends NotFoundError {}
