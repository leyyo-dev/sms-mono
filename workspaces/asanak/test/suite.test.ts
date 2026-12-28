import { SmsAsanak } from '@leyyo/sms-asanak';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, KEYS, sentOf } from './asanak-api.ts';

/** Asanak's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: answerOf(1008, 401, 'Username or Password is not valid.'),
  quota: answerOf(1006, 402),
  timeout: 'hang',
  rejected: answerOf(1008, 400),
  'invalid-number': answerOf(1010, 406),
  provider: answerOf(1004, 500),
  unavailable: { status: 503 },
};

const api = useFakeApi((request) => sentOf(request));

// The behaviour of every driver, against a fake of Asanak's web service.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsAsanak.create('suite')
    .configure({ ...KEYS, from: '+982100000000', baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // Obviously made-up numbers of Iran, the only country the driver sends to.
    recipients: ['+98 912 000 0001', '+989120000002', '+98 (912) 000-0003'],
    // A sender is a line, a template takes a number, and there is no send time and no validity.
    refuses: ['from', 'template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
