import { SmsSendhub } from '@leyyo/sms-sendhub';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS } from './sendhub-api.ts';

/** SendHub's answer for each failure the suite asks for. */
const FAILURES: Readonly<Partial<Record<SmsSuiteFailure, FakeAnswer>>> = {
  // SendHub documents no error for a number, so there is no `invalid-number`.
  authentication: errorOf(401),
  quota: errorOf(420),
  rejected: errorOf(400),
  timeout: 'hang',
  provider: { status: 500 },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(answerOf);

// The behaviour of every driver, against a fake of SendHub's API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSendhub.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // SendHub takes +1 numbers only: the 555-01xx range for fiction.
    recipients: ['+1 202 555 0123', '+12025550124', '+1 (202) 555-0125'],
    // The API has no templates and no validity.
    refuses: ['template', 'validity'],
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
