// Sinch Verification (one-time codes): the verification driver beside the SMS driver of the package.
import '../leyyo/guard.ts';

export {
  SMS_VERIFY_SINCH_BASE_URL,
  SMS_VERIFY_SINCH_CONFIG,
  SmsVerifySinchConfig,
  type SmsVerifySinchAuth,
  type SmsVerifySinchOptions,
} from '../config/sinch-verify.config.ts';
export { SmsVerifySinch, SmsVerifySinchSetup } from './sinch-verify.ts';
