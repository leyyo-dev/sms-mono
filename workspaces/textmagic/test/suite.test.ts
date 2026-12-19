import { SmsTextmagic } from '@leyyo/sms-textmagic';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, invalidPhonesOf, KEYS, scheduledOf, sentOf } from './textmagic-api.ts';

/** Textmagic's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'Wrong username and token combination.'),
  quota: errorOf(429, 'Too Many Requests'),
  timeout: 'hang',
  rejected: errorOf(400, 'Validation Failed', { common: ['Message text is too long.'] }),
  'invalid-number': invalidPhonesOf(),
  provider: errorOf(500, 'Internal server error.'),
  unavailable: errorOf(503, 'Service unavailable.'),
};

const api = useFakeApi((request) =>
  // A scheduled send carries `sendingTime` and gets a schedule id.
  request.text.includes('"sendingTime"') ? scheduledOf(api.delivered) : sentOf(api.delivered),
);

// The behaviour of every driver, against a fake of Textmagic's REST API v2.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsTextmagic.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // Templates take no values (and their ids are integers); the request has no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
