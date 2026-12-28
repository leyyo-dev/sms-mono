import { ErrorDef, UnprocessableContentError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The provider says a recipient's number cannot get an SMS: it does not exist, it is a landline,
 * its country or network is not served, or it is not a mobile number at all (422). The number is
 * in E.164 (the base checked it); sending to it again fails again.
 */
@ErrorDef(FQN, {
  message: 'SMS connection {{connection}} was told a number cannot get an SMS ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsInvalidNumberError extends UnprocessableContentError {}
