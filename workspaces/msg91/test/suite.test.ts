import { SmsMsg91 } from '@leyyo/sms-msg91';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf, TEMPLATE } from './msg91-api.ts';

/** MSG91's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(200, '207'),
  quota: errorOf(200, '301'),
  timeout: 'hang',
  rejected: errorOf(200, '402'),
  'invalid-number': errorOf(200, '202'),
  provider: errorOf(500),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of MSG91's Flow API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsMsg91.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The Flow API sends approved templates only, without a validity.
    refuses: ['text', 'validity'],
    template: TEMPLATE,
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
