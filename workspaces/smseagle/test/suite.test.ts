import { SmsSmseagle } from '@leyyo/sms-smseagle';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, fieldOf, KEYS, sentOf } from './smseagle-api.ts';

/** The device's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'Invalid API key.'),
  quota: errorOf(429, 'Too many requests'),
  timeout: 'hang',
  rejected: fieldOf('text'),
  'invalid-number': fieldOf('to'),
  provider: { status: 500, body: '' },
  unavailable: { status: 503, body: '' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of the API v2 of an SMSEagle device.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmseagle.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // A device sends from its SIM card, and its API has no templates.
    refuses: ['from', 'template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
