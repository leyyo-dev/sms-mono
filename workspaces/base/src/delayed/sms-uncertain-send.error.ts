import { ConflictError, ErrorDef } from '@leyyo/core';
import { FQN } from '../namespace.ts';

/**
 * A scheduled SMS may have reached some recipients and is not sent to them again (409, so the
 * delayed job is parked at once, never tried again): their call timed out, broke once made or
 * got a 5xx (`params.recipients.unknown` counts them, `sensitive['recipients']` names them). Their
 * delivery reports say whether it went. Rescheduling the parked job sends to every recipient of
 * the message again.
 */
@ErrorDef(FQN, {
  message: 'A scheduled SMS on connection {{connection}} may have gone; it is not sent again',
})
export class SmsUncertainSendError extends ConflictError {}
