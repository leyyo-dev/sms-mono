import { SmsVonage } from '@leyyo/sms-vonage';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './vonage-api.ts';

/** Vonage's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf('4'),
  quota: errorOf('9'),
  timeout: 'hang',
  rejected: errorOf('7'),
  'invalid-number': errorOf('33'),
  provider: errorOf('5'),
  unavailable: { status: 503, body: { error: 'unavailable (fake)' } },
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Vonage's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsVonage.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS API has neither templates nor scheduling.
    refuses: ['template', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
