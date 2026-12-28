import { SmsCpsms } from '@leyyo/sms-cpsms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './cpsms-api.ts';

/** CPSMS.dk's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401),
  quota: errorOf(402),
  timeout: 'hang',
  rejected: errorOf(400),
  'invalid-number': errorOf(409),
  provider: errorOf(500),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request));

// The behaviour of every driver, against a fake of CPSMS.dk's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsCpsms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API has no templates and no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
