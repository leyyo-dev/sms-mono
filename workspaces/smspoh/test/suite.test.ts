import { SmsSmspoh } from '@leyyo/sms-smspoh';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS } from './smspoh-api.ts';

/** SMSPoh's answer for each failure the suite asks for; nothing tells a wrong number apart. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer | undefined>> = {
  authentication: errorOf(401),
  quota: errorOf(429),
  rejected: errorOf(400),
  'invalid-number': undefined,
  timeout: 'hang',
  provider: errorOf(500),
  unavailable: errorOf(503),
};

const api = useFakeApi(answerOf);

// The behaviour of every driver, against a fake of SMSPoh's API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmspoh.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API has no templates and no validity; its send time names no time zone.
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
