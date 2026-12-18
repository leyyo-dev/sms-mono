import { SmsMocean } from '@leyyo/sms-mocean';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, sentOf, TOKEN } from './mocean-api.ts';

/** Mocean's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(1),
  quota: errorOf(2),
  timeout: 'hang',
  rejected: errorOf(50),
  'invalid-number': errorOf(28),
  provider: errorOf(24),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Mocean's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsMocean.create('suite')
    .configure({ ...TOKEN, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // No templates.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
