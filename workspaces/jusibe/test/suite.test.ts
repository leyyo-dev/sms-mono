import { SmsJusibe } from '@leyyo/sms-jusibe';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './jusibe-api.ts';

/** Jusibe's answer for each failure the suite asks for; nothing tells a wrong number apart. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer | undefined>> = {
  authentication: errorOf(401),
  quota: errorOf(429),
  timeout: 'hang',
  rejected: errorOf(400),
  'invalid-number': undefined,
  provider: errorOf(500),
  unavailable: errorOf(503),
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of Jusibe's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsJusibe.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // Only Nigerian numbers; these are made up.
    recipients: ['+234 800 000 0001', '+2348000000002', '+234 (800) 000-0003'],
    // One text, sent at once.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      const answer = FAILURES[failure];
      if (answer === undefined) {
        return false;
      }
      api.next.push(answer);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
