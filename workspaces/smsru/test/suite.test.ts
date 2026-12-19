import { SmsSmsru } from '@leyyo/sms-smsru';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './smsru-api.ts';

/** SMS.ru's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(200),
  quota: errorOf(201),
  timeout: 'hang',
  rejected: errorOf(216),
  'invalid-number': errorOf(202),
  provider: errorOf(500),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of SMS.ru's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsru.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // SMS.ru matches templates by their text; it takes no template id.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
