import { SmsWebsms } from '@leyyo/sms-websms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './websms-api.ts';

/** websms's answer for each failure the suite asks for: a `statusCode` inside a 200, mostly. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(4001),
  quota: errorOf(4013),
  timeout: 'hang',
  rejected: errorOf(4031),
  'invalid-number': errorOf(4002),
  provider: errorOf(5000),
  unavailable: errorOf(5003),
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of the websms REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsWebsms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // No templates; the text endpoint has no send time.
    refuses: ['template', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
