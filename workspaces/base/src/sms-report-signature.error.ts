import { ErrorDef, UnauthorizedError } from '@leyyo/core';
import { FQN } from './namespace.ts';

/**
 * A delivery report could not be verified: its signature (or the secret of its address) is
 * missing or does not match, or it came too late (401). Never act on it.
 */
@ErrorDef(FQN, {
  message: 'Delivery report for {{connection}} could not be verified ({{reason}})',
})
export class SmsReportSignatureError extends UnauthorizedError {}
