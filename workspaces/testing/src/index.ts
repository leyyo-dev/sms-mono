// The shared tests of the sms packages. They need Vitest, so they live in this test-only
// package (a dev dependency); the fakes that need no Vitest stay in `@leyyo/sms/testing`.
import './leyyo/guard.ts';

export {
  smsSuite,
  type SmsSuiteFactory,
  type SmsSuiteFailure,
  type SmsSuiteRefusal,
  type SmsSuiteTarget,
} from './suite.ts';
export { smsTransportCheck, type SmsTransportCase } from './transport.ts';
export {
  smsVerifySuite,
  type SmsVerifySuiteFactory,
  type SmsVerifySuiteFailure,
  type SmsVerifySuiteTarget,
} from './verify-suite.ts';
