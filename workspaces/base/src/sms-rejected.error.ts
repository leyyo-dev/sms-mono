import { ErrorDef, UnprocessableContentError } from '@leyyo/core';

/**
 * The provider refused this message: a recipient who opted out or is blocked, content it does
 * not take (too long, blocked words, a template that does not fit), a field it does not know
 * (422). Sending it again as it is fails again.
 */
@ErrorDef({
  message: 'SMS connection {{connection}} was refused the message by the provider ({{op}})',
  fqn: 'leyyo.sms.SmsRejectedError',
})
export class SmsRejectedError extends UnprocessableContentError {}
