import { SmsPlivo } from '@leyyo/sms-plivo';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, invalidOf, KEYS, sentOf } from './plivo-api.ts';

/** Plivo's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'authentication_failed'),
  quota: errorOf(429, 'rate_limit_exceeded'),
  timeout: 'hang',
  rejected: errorOf(400, 'invalid_parameter'),
  'invalid-number': invalidOf('447700900123'),
  provider: errorOf(500, 'server error'),
  unavailable: errorOf(503, 'unavailable'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Plivo's Message API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsPlivo.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // Plivo's templates are WhatsApp's only; the Message API sends at once.
    refuses: ['template', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
