import { ErrorDef, ServiceUnavailableError } from '@leyyo/core';

/**
 * The provider's API cannot be reached: a refused or dropped connection, a DNS
 * failure, a connection that is closed. The only class that marks an optional connection down
 * (503).
 */
@ErrorDef({
  message: 'SMS connection {{connection}} is unavailable ({{op}})',
  fqn: 'leyyo.sms.SmsUnavailableError',
})
export class SmsUnavailableError extends ServiceUnavailableError {}
