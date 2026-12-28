import { ErrorDef, BadGatewayError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from '../internal-params.ts';

/**
 * Any other failure of the provider or of its answer (502).
 */
@ErrorDef(FQN, {
  message: 'Verification connection {{connection}} failed ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsVerifyProviderError extends BadGatewayError {}
