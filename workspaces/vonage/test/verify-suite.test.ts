import { smsVerifies } from '@leyyo/sms/verify';
import { smsVerifySuite, type SmsVerifySuiteFailure } from '@leyyo/sms-testing';
import { SmsVerifyVonage } from '@leyyo/sms-vonage/verify';
import { attachFetch, type FakeAnswer } from './fake-api.ts';
import { problemOf, useFakeVerify, VERIFY_KEYS } from './fake-verify-api.ts';

/** The Verify API's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsVerifySuiteFailure, FakeAnswer>> = {
  authentication: problemOf(401, 'unauthorized'),
  quota: problemOf(429, 'throttled'),
  timeout: 'hang',
  rejected: problemOf(422, 'invalid-params'),
  'not-found': problemOf(404, 'request-not-found'),
  provider: problemOf(500, 'internal-error'),
  unavailable: { status: 503, body: { error: 'unavailable (fake)' } },
};

const fake = useFakeVerify();

// The behaviour of every verification driver, against a fake of Vonage's Verify API v2.
smsVerifySuite(3, async () => {
  attachFetch();
  const verify = SmsVerifyVonage.create('suite')
    .configure({ ...VERIFY_KEYS, baseUrl: fake.api.url(), callTimeoutMs: 1000 })
    .attach();
  await verify.connect();
  return {
    verify,
    codeOf: fake.codeOf,
    failNext: (failure) => {
      fake.api.next.push(FAILURES[failure]);
      return true;
    },
    calls: () => fake.api.requests().length,
    dispose: () => {
      smsVerifies.$testReset();
      return Promise.resolve();
    },
  };
});
