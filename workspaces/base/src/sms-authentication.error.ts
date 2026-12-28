import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The provider refused the credentials (a wrong API key, token or password, a key without the
 * right to send) or the sender (a sender id or a number not registered for the account): a
 * problem of the setup (500), not of the connection, so it never marks the connection down.
 */
@ErrorDef(FQN, {
  message: 'SMS connection {{connection}} was refused its credentials or its sender ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsAuthenticationError extends BaseError {}
