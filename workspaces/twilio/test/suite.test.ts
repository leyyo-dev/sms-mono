import { SmsTwilio } from '@leyyo/sms-twilio';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './twilio-api.ts';

/** Twilio's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 20003),
  quota: errorOf(429, 20429),
  timeout: 'hang',
  rejected: errorOf(400, 21610),
  'invalid-number': errorOf(400, 21211),
  provider: errorOf(500, 20500),
  unavailable: errorOf(503, 20503),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Twilio's Messages API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsTwilio.create('suite')
    .configure({
      ...KEYS,
      messagingServiceSid: `MG${'0'.repeat(32)}`,
      baseUrl: api.url(),
      from: 'Velo',
      callTimeoutMs: 1000,
    })
    .attach();
  await sms.connect();
  return {
    sms,
    // Twilio's Content templates are not mapped.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
