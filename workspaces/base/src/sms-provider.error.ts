import { BadGatewayError, ErrorDef } from '@leyyo/core';
import { FQN } from './namespace.ts';

/** Any other failure of the provider or of the driver's library (502). */
@ErrorDef(FQN, {
  message: 'SMS connection {{connection}} failed ({{op}})',
})
export class SmsProviderError extends BadGatewayError {}
