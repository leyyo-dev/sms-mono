import './guard.ts';

export {
  SMS_ACS_API_VERSION,
  SMS_ACS_CONFIG,
  SMS_ACS_LOGIN_URL,
  SMS_ACS_MAX_RECIPIENTS,
  SMS_ACS_MAX_TEXT,
  SMS_ACS_SCOPE,
  SmsAcsConfig,
  type SmsAcsOptions,
} from './config/acs.config.ts';
export { SmsAcs, SmsAcsSetup, type SmsAcsNative } from './acs.ts';
