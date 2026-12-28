import { SmsSmsmessenger } from '@leyyo/sms-smsmessenger';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './smsmessenger-api.ts';

/** The API's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: 'Unauthorized' },
  quota: { status: 429, body: 'Too Many Requests' },
  timeout: 'hang',
  rejected: errorOf(400, 3, 'Message cannot be empty'),
  'invalid-number': errorOf(400, 2, 'Invalid mobile number'),
  provider: { status: 500, body: 'Internal Server Error' },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of the SMSMessenger REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsmessenger.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API takes no sender and no template, and names no time zone for its send time.
    refuses: ['from', 'template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
