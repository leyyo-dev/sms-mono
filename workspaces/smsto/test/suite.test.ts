import { SmsSmsto } from '@leyyo/sms-smsto';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { campaignOf, errorOf, invalidToOf, KEYS, sentOf } from './smsto-api.ts';

/** SMS.to's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'Invalid API Key or Token'),
  quota: errorOf(429, 'Too Many Attempts.'),
  timeout: 'hang',
  rejected: errorOf(400, 'The message cannot be sent.'),
  'invalid-number': invalidToOf(),
  provider: errorOf(500, 'Internal server error.'),
  unavailable: errorOf(503, 'Service Unavailable'),
};

const api = useFakeApi((request) =>
  // A scheduled send lists its recipients in `messages` and gets a campaign id.
  request.text.includes('"messages"') ? campaignOf(api.delivered) : sentOf(api.delivered),
);

// The behaviour of every driver, against a fake of SMS.to's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsto.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS API has no templates and no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
