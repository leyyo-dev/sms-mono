import { BadGatewayError, ErrorDef } from '@leyyo/core';

/** Any other failure of the provider or of the driver's library (502). */
@ErrorDef({
  message: 'SMS connection {{connection}} failed ({{op}})',
  fqn: 'leyyo.sms.SmsProviderError',
})
export class SmsProviderError extends BadGatewayError {}
