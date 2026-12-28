import { ErrorDef, TooManyRequestsError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The provider refused the message for a limit: a rate, a daily quota, a plan's volume, a busy
 * server (429, like every quota of a dependency in leyyo). The connection stays up.
 */
@ErrorDef(FQN, {
  message: 'SMS connection {{connection}} reached a limit of the provider ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsQuotaError extends TooManyRequestsError {}
