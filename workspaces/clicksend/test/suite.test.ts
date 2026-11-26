import { SmsClicksend } from '@leyyo/sms-clicksend';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './clicksend-api.ts';

/** ClickSend's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'INVALID_CREDENTIALS'),
  quota: errorOf(429, 'TOO_MANY_REQUESTS'),
  timeout: 'hang',
  rejected: errorOf(400, 'MISSING_REQUIRED_FIELDS'),
  'invalid-number': errorOf(400, 'INVALID_RECIPIENT'),
  provider: errorOf(500, 'INTERNAL_SERVER_ERROR'),
  unavailable: { status: 503 },
};

const api = useFakeApi((request) => sentOf(request));

// The behaviour of every driver, against a fake of ClickSend's Send SMS endpoint.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsClicksend.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The send takes no template and no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
