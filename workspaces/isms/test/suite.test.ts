import { SmsIsms } from '@leyyo/sms-isms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS } from './isms-api.ts';

/** iSMS's answer for each failure the suite asks for. */
const FAILURES: Readonly<Partial<Record<SmsSuiteFailure, FakeAnswer>>> = {
  authentication: errorOf(-1001),
  quota: errorOf(-1004),
  rejected: errorOf(-1009),
  'invalid-number': errorOf(-1008),
  timeout: 'hang',
  provider: { status: 500 },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(answerOf);

// The behaviour of every driver, against a fake of iSMS's API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsIsms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'VELO', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API has no templates and no validity; the format of its send time is not documented.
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
