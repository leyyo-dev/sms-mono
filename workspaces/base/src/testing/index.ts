// A memory connection for tests of code that sends SMS, and the shared tests of SMS drivers
// (the suite needs Vitest).
export {
  SmsMemory,
  SmsMemorySetup,
  type SmsMemoryMessage,
  type SmsMemoryOptions,
} from './memory.ts';
export {
  smsSuite,
  type SmsSuiteFactory,
  type SmsSuiteFailure,
  type SmsSuiteRefusal,
  type SmsSuiteTarget,
} from './suite.ts';
