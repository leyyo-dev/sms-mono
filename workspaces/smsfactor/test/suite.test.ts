import { SmsSmsfactor } from '@leyyo/sms-smsfactor';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './smsfactor-api.ts';

/** SMSFactor's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(-1, 401),
  quota: errorOf(-3),
  timeout: 'hang',
  rejected: errorOf(-7),
  'invalid-number': sentOf(0, { sent: 0, invalid: 1 }),
  provider: errorOf(-99),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of SMSFactor's API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsfactor.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // No templates, no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
