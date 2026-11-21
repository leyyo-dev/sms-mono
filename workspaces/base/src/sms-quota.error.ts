import { ErrorDef, TooManyRequestsError } from '@leyyo/core';

/**
 * The provider refused the message for a limit: a rate, a daily quota, a plan's volume, a busy
 * server (429, like every quota of a dependency in leyyo). The connection stays up.
 */
@ErrorDef({
  message: 'SMS connection {{connection}} reached a limit of the provider ({{op}})',
  fqn: 'leyyo.sms.SmsQuotaError',
})
export class SmsQuotaError extends TooManyRequestsError {}
