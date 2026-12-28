import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from '../internal-params.ts';

/**
 * The provider refused the credentials, the service or the application of the connection (a 500):
 * a mistake of the deployment, never of the caller.
 */
@ErrorDef(FQN, {
  message:
    'Verification connection {{connection}} was refused its credentials or its service ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsVerifyAuthenticationError extends BaseError {}
