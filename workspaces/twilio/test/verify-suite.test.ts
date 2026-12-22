import { smsVerifies } from '@leyyo/sms/verify';
import { SmsVerifyTwilio } from '@leyyo/sms-twilio/verify';
import { smsVerifySuite, type SmsVerifySuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, type FakeAnswer } from './fake-api.ts';
import { useFakeVerifyApi, VERIFY_KEYS } from './fake-verify-api.ts';
import { errorOf } from './twilio-api.ts';

/**
 * Twilio's answer for each failure the suite asks for. `not-found` needs none: the suite checks
 * an id that is no Verification SID, which the driver answers itself.
 */
const FAILURES: Readonly<Record<SmsVerifySuiteFailure, FakeAnswer | undefined>> = {
  authentication: errorOf(401, 20003),
  quota: errorOf(429, 60203),
  timeout: 'hang',
  rejected: errorOf(400, 60200),
  'not-found': undefined,
  provider: errorOf(500, 20500),
  unavailable: errorOf(503, 20503),
};

const api = useFakeVerifyApi();

// The behaviour of every verification driver, against a fake of Twilio's Verify API.
smsVerifySuite(3, async () => {
  attachFetch();
  const verify = SmsVerifyTwilio.create('suite')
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
