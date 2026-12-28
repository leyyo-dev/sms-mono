import { SmsSmsc } from '@leyyo/sms-smsc';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './smsc-api.ts';

/** SMSC's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(2),
  quota: errorOf(3),
  timeout: 'hang',
  rejected: errorOf(6),
  'invalid-number': errorOf(7),
  provider: errorOf(99),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of SMSC's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsc.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // A send takes no template.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
