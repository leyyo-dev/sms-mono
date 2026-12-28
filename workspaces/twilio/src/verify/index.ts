// Twilio Verify (one-time codes): the verification driver beside the SMS driver of the package.
import '../leyyo/guard.ts';

export {
  SMS_VERIFY_TWILIO_BASE_URL,
  SMS_VERIFY_TWILIO_CONFIG,
  SmsVerifyTwilioConfig,
  type SmsVerifyTwilioOptions,
} from '../config/twilio-verify.config.ts';
export { SmsVerifyTwilio, SmsVerifyTwilioSetup } from './twilio-verify.ts';
