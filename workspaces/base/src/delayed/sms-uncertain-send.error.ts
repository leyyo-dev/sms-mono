import { ErrorDef, UnprocessableContentError } from '@leyyo/core';
import { FQN } from '../namespace.ts';

/**
 * A scheduled SMS may have reached some recipients and is not sent to them again (422, so the
 * delayed job is parked at once, never tried again; delayed jobs try a 409 again since
 * 2026-11-26, so this is not a conflict): their call timed out, broke once made or
 * got a 5xx (`params.recipients.unknown` counts them, `sensitive['recipients']` names them). Their
 * delivery reports say whether it went. Rescheduling the parked job sends to every recipient of
 * the message again.
 */
@ErrorDef(FQN, {
  message: 'A scheduled SMS on connection {{connection}} may have gone; it is not sent again',
})
export class SmsUncertainSendError extends UnprocessableContentError {}
