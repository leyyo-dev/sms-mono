import { SmsSpirius } from '@leyyo/sms-spirius';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './spirius-api.ts';

/** Spirius's answer for each failure the suite asks for: only HTTP statuses, no codes. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'Not authenticated'),
  quota: errorOf(429, 'Rate limit exceeded'),
  timeout: 'hang',
  rejected: errorOf(400, "Missing 'from' parameter"),
  // Spirius has no answer of its own for a bad number; the suite leaves it to the status.
  'invalid-number': errorOf(400),
  provider: errorOf(500, 'Internal error'),
  unavailable: errorOf(503),
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of the Spirius SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSpirius.create('suite')
    .configure({ ...KEYS, baseUrl: `${api.url()}/v1`, from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // No templates.
    refuses: ['template'],
    failNext: (failure) => {
      if (failure === 'invalid-number') {
        return false;
      }
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
