import { SmsSkebby } from '@leyyo/sms-skebby';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS } from './skebby-api.ts';

/** Skebby's answer for each failure the suite asks for; it has no code for an invalid number. */
const FAILURES: Readonly<Partial<Record<SmsSuiteFailure, FakeAnswer>>> = {
  authentication: errorOf(401, 'Unauthorized'),
  quota: errorOf(429, 'Too many requests'),
  timeout: 'hang',
  rejected: errorOf(400, 'Invalid input'),
  provider: errorOf(500, 'Internal error'),
  unavailable: errorOf(503, 'Service unavailable'),
};

const api = useFakeApi(answerOf);

// The behaviour of every driver, against a fake of Skebby's REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSkebby.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API sends a text; it has no templates.
    refuses: ['template'],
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
