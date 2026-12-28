import { SmsFiretext } from '@leyyo/sms-firetext';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, KEYS, sentOf } from './firetext-api.ts';

/** FireText's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: answerOf(1, 'Authentication error'),
  quota: answerOf(7, 'Insufficient credit'),
  timeout: 'hang',
  rejected: answerOf(5, 'Message error'),
  'invalid-number': answerOf(2, 'Destination number(s) error'),
  provider: { status: 500, body: 'Internal Server Error' },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of FireText's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsFiretext.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // A template with values, a send time and a validity have no place in the request.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
