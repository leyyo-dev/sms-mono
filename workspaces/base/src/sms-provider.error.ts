import { BadGatewayError, ErrorDef } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { SMS_INTERNAL_PARAMS } from './internal-params.ts';

/** Any other failure of the provider or of the driver's library (502). */
@ErrorDef(FQN, {
  message: 'SMS connection {{connection}} failed ({{op}})',
  internalParams: SMS_INTERNAL_PARAMS,
})
export class SmsProviderError extends BadGatewayError {}
