import { SmsAltiria } from '@leyyo/sms-altiria';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './altiria-api.ts';

/** Altiria's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(103, 401),
  quota: errorOf(111, 402),
  timeout: 'hang',
  rejected: errorOf(105),
  'invalid-number': errorOf(102),
  provider: errorOf(101, 500),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of Altiria's REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsAltiria.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS endpoint takes a text.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
