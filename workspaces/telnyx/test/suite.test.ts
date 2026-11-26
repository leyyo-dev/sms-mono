import { SmsTelnyx } from '@leyyo/sms-telnyx';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './telnyx-api.ts';

/** Telnyx's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, '10009'),
  quota: errorOf(429, '10011'),
  timeout: 'hang',
  rejected: errorOf(400, '40300'),
  'invalid-number': errorOf(400, '40310'),
  provider: errorOf(500, '10007'),
  unavailable: errorOf(503, '10037'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Telnyx's Messaging API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsTelnyx.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // Telnyx's templates are not SMS ones; a message has no validity of its own.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
