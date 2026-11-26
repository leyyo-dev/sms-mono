// A memory connection for tests of code that sends SMS; the shared tests of SMS drivers (they need
// Vitest) are in `@leyyo/sms/testing/suite`.
export {
  SmsMemory,
  SmsMemorySetup,
  type SmsMemoryMessage,
  type SmsMemoryOptions,
} from './memory.ts';
