// A memory connection for tests of code that sends SMS; the shared tests of SMS drivers (they need
// Vitest) are in `@leyyo/sms-testing`.
export {
  SmsMemory,
  SmsMemorySetup,
  type SmsMemoryMessage,
  type SmsMemoryOptions,
} from './memory.ts';
export {
  SmsVerifyMemory,
  SmsVerifyMemorySetup,
  type SmsVerifyMemoryEntry,
  type SmsVerifyMemoryOptions,
} from './verify-memory.ts';
