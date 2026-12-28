import { SmsCheapglobalsms } from '@leyyo/sms-cheapglobalsms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS, sentOf } from './cheapglobalsms-api.ts';

/** CheapGlobalSMS's answer for each failure the suite asks for. */
const FAILURES: Readonly<Partial<Record<SmsSuiteFailure, FakeAnswer>>> = {
  authentication: errorOf('4'),
  quota: errorOf('12'),
  rejected: errorOf('8'),
  'invalid-number': sentOf([]),
  timeout: 'hang',
  provider: { status: 500 },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(answerOf);

// The behaviour of every driver, against a fake of CheapGlobalSMS's API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsCheapglobalsms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'VELO', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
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
