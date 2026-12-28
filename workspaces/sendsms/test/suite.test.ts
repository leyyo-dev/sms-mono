import { SmsSendsms } from '@leyyo/sms-sendsms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './sendsms-api.ts';

/** The API's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf('invalid_key', 401),
  quota: errorOf('out_of_credit', 402),
  timeout: 'hang',
  rejected: errorOf('recipient_blocklisted', 422),
  'invalid-number': errorOf('invalid_phone_number', 400),
  provider: errorOf('internal_error', 500),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of the sendSMS Hub API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSendsms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // An SMS has no template, and goes at once.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
