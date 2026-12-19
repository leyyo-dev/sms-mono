import { SmsOctopush } from '@leyyo/sms-octopush';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './octopush-api.ts';

/** Octopush's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: { code: 401, message: 'Authentication failure.' } },
  quota: errorOf(104),
  timeout: 'hang',
  rejected: errorOf(121),
  'invalid-number': errorOf(103),
  provider: errorOf(500, 500),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Octopush's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsOctopush.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS campaign takes a text, and it has no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
