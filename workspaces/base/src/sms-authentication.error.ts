import { BaseError, ErrorDef } from '@leyyo/core';

/**
 * The provider refused the credentials (a wrong API key, token or password, a key without the
 * right to send) or the sender (a sender id or a number not registered for the account): a
 * problem of the setup (500), not of the connection, so it never marks the connection down.
 */
@ErrorDef({
  message: 'SMS connection {{connection}} was refused its credentials or its sender ({{op}})',
  fqn: 'leyyo.sms.SmsAuthenticationError',
})
export class SmsAuthenticationError extends BaseError {}
