import { BadRequestError, ErrorDef } from '@leyyo/core';
import { FQN } from './namespace.ts';

/**
 * The message itself is wrong, found before anything is sent (400): no recipient, a number that
 * is not in E.164, a sender that is none of the kinds, no text and no template (or both), a send
 * time in the past. `field` names the part: `from`, `to`, `text`, `template`, `reference`,
 * `send-at`, `validity`, `tags`. A driver also refuses so what its provider cannot take.
 */
@ErrorDef(FQN, {
  message: 'SMS message for {{connection}} is invalid ({{field}})',
})
export class SmsInvalidError extends BadRequestError {}
