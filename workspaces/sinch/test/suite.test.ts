import { SmsSinch } from '@leyyo/sms-sinch';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './sinch-api.ts';

/** Sinch's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401),
  quota: errorOf(429),
  timeout: 'hang',
  rejected: errorOf(400, 'syntax_constraint_violation'),
  'invalid-number': errorOf(403, 'illegal_number_type'),
  provider: errorOf(500),
  unavailable: errorOf(503),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Sinch's batches API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSinch.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // A text batch has no templates of the provider.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
