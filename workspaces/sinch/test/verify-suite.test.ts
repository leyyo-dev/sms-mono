import { smsVerifies } from '@leyyo/sms/verify';
import { SmsVerifySinch } from '@leyyo/sms-sinch/verify';
import { smsVerifySuite, type SmsVerifySuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, type FakeAnswer } from './fake-api.ts';
import { errorOf, useFakeVerifyApi, VERIFY_KEYS } from './fake-verify-api.ts';

/**
 * Sinch's answer for each failure the suite asks for. `not-found` needs none: the suite checks an
 * id that is not of this driver, which the driver answers itself.
 */
const FAILURES: Readonly<Record<SmsVerifySuiteFailure, FakeAnswer | undefined>> = {
  authentication: errorOf(401, 40102),
  quota: errorOf(429, 42901),
  timeout: 'hang',
  rejected: errorOf(400, 40001),
  'not-found': undefined,
  provider: errorOf(500, 50000),
  unavailable: errorOf(503, 50300),
};

const api = useFakeVerifyApi();

// The behaviour of every verification driver, against a fake of Sinch's Verification API.
smsVerifySuite(3, async () => {
  attachFetch();
  const verify = SmsVerifySinch.create('suite')
    .configure({ ...VERIFY_KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await verify.connect();
  return {
    verify,
    codeOf: (id) => api.codeOf(id),
    failNext: (failure) => {
      const answer = FAILURES[failure];
      if (answer !== undefined) {
        api.next.push(answer);
      }
      return true;
    },
    calls: () => api.requests().length,
    dispose: () => {
      smsVerifies.$testReset();
      return Promise.resolve();
    },
  };
});
