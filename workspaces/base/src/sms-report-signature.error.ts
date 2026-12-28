import { ErrorDef, UnauthorizedError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * A delivery report could not be verified: its signature (or the secret of its address) is
 * missing or does not match, or it came too late (401). Never act on it.
 */
@ErrorDef(FQN, {
  message: 'SMS connection {{connection}} could not verify a delivery report ({{reason}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsReportSignatureError extends UnauthorizedError {}
