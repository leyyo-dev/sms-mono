import { SmsLabsmobile } from '@leyyo/sms-labsmobile';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './labsmobile-api.ts';

/** LabsMobile's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: { code: '401', message: 'Unauthorized' } },
  quota: errorOf('35'),
  timeout: 'hang',
  rejected: errorOf('27', 400),
  'invalid-number': errorOf('23'),
  provider: errorOf('30', 500),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of LabsMobile's JSON API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsLabsmobile.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API takes a text, and it has no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
