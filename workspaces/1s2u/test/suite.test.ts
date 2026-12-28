import { Sms1s2u } from '@leyyo/sms-1s2u';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, KEYS, sentOf } from './1s2u-api.ts';

/** 1s2u's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: answerOf('00'),
  quota: answerOf('0020'),
  timeout: 'hang',
  rejected: answerOf('0050'),
  'invalid-number': answerOf('0041'),
  provider: answerOf('0099'),
  unavailable: answerOf('0000'),
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of 1s2u's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = Sms1s2u.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API has no templates, no send time and no validity.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
