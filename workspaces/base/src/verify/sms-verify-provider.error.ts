import { ErrorDef, BadGatewayError } from '@leyyo/core';
import { FQN } from '../namespace.ts';

/**
 * Any other failure of the provider or of its answer (502).
 */
@ErrorDef(FQN, {
  message: 'Verification connection {{connection}} failed ({{op}})',
})
export class SmsVerifyProviderError extends BadGatewayError {}
