import { smsVerifies } from '@leyyo/sms/verify';
import { smsVerifySuite, type SmsVerifySuiteFailure } from '@leyyo/sms-testing';
import { SmsVerifyInfobip } from '@leyyo/sms-infobip/verify';
import { attachFetch, type FakeAnswer } from './fake-api.ts';
import { errorOf, useFakeVerify, VERIFY_KEYS } from './fake-verify-api.ts';

/** The 2FA API's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsVerifySuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'UNAUTHORIZED'),
  quota: errorOf(429, 'TOO_MANY_REQUESTS'),
  timeout: 'hang',
  rejected: errorOf(400, 'BAD_REQUEST'),
  'not-found': errorOf(404, 'NOT_FOUND'),
  provider: errorOf(500, 'GENERAL_ERROR'),
  unavailable: { status: 503, body: { error: 'unavailable (fake)' } },
};

const fake = useFakeVerify();

// The behaviour of every verification driver, against a fake of Infobip's 2FA API.
smsVerifySuite(3, async () => {
  attachFetch();
  const verify = SmsVerifyInfobip.create('suite')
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
