import { ErrorDef, UnprocessableContentError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The provider refused this message: a recipient who opted out or is blocked, content it does
 * not take (too long, blocked words, a template that does not fit), a field it does not know
 * (422). Sending it again as it is fails again.
 */
@ErrorDef(FQN, {
  message: 'SMS connection {{connection}} was refused the message by the provider ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsRejectedError extends UnprocessableContentError {}
