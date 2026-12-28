// Verification (one-time codes) through the providers' verify APIs: an area of its own beside
// the SMS connections, with its own base, pool, host, errors and metrics.
import '../leyyo/guard.ts';
import './verify-literals.ts';

export {
  SMS_VERIFY_CALL_TIMEOUT_MS,
  SMS_VERIFY_DEFAULT_NAME,
  SmsVerifyBase,
  type SmsVerifyBaseLeyyo,
  type SmsVerifyErrorClass,
  type SmsVerifyOptions,
  type SmsVerifySettings,
  type SmsVerifyTransport,
} from './verify-base.ts';
export { SmsVerifyAuthenticationError } from './sms-verify-authentication.error.ts';
export { SmsVerifyInvalidError } from './sms-verify-invalid.error.ts';
export { SmsVerifyNotFoundError } from './sms-verify-not-found.error.ts';
export { SmsVerifyProviderError } from './sms-verify-provider.error.ts';
export { SmsVerifyQuotaError } from './sms-verify-quota.error.ts';
export { SmsVerifyRejectedError } from './sms-verify-rejected.error.ts';
export { SmsVerifyTimeoutError } from './sms-verify-timeout.error.ts';
export { SmsVerifyUnavailableError } from './sms-verify-unavailable.error.ts';
export type { SmsVerifyChannel } from './sms-verify-channel.ts';
export { SmsVerifyChannelItems } from './sms-verify-channel.ts';
export type { SmsVerifyStatus } from './sms-verify-status.ts';
export { SmsVerifyStatusItems } from './sms-verify-status.ts';
export type {
  SmsVerifyCheck,
  SmsVerifyChecked,
  SmsVerifyRequest,
  SmsVerifySent,
  SmsVerifyStarted,
  WireVerify,
} from './verification.ts';
export { SMS_VERIFY_CONFIG, SmsVerifyConfig } from '../config/sms-verify.config.ts';
export { SmsVerifyHost } from './verify-host.ts';
export type { SmsVerifyHook } from './verify-hooks.ts';
export { InjectSmsVerify } from './verify-inject.ts';
export {
  smsVerifyMetrics,
  type SmsVerifyMetrics,
  type SmsVerifyOp,
  type SmsVerifyOutcome,
} from './verify-metrics.ts';
export { smsVerifies, type SmsVerifyBaseClass, type SmsVerifyPool } from './verify-pool.ts';
export { SmsVerifySetup, type SmsVerifyFactory, type SmsVerifySetupLeyyo } from './verify-setup.ts';
