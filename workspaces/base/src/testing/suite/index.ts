// The shared tests (they need Vitest); `@leyyo/sms/testing` loads without it, so a script or
// an example can take its memory drivers and helpers next to those of other packages.
export {
  smsSuite,
  type SmsSuiteFactory,
  type SmsSuiteFailure,
  type SmsSuiteRefusal,
  type SmsSuiteTarget,
} from './suite.ts';
