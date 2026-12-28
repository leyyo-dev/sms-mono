// Vonage Verify: the verification (one-time code) driver, beside the SMS driver of the package.
import '../leyyo/guard.ts';

export {
  SMS_VERIFY_VONAGE_BASE_URL,
  SMS_VERIFY_VONAGE_CONFIG,
  SmsVerifyVonageConfig,
  type SmsVerifyVonageOptions,
} from '../config/vonage-verify.config.ts';
export { SmsVerifyVonage, SmsVerifyVonageSetup } from './vonage-verify.ts';
