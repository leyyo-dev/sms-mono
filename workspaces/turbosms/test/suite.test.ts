import { SmsTurbosms } from '@leyyo/sms-turbosms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, KEYS, sentOf } from './turbosms-api.ts';

/** TurboSMS's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: answerOf(301),
  quota: answerOf(203),
  timeout: 'hang',
  rejected: answerOf(412),
  'invalid-number': answerOf(305),
  provider: answerOf(9000),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of TurboSMS's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsTurbosms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // An SMS alone has no validity.
    refuses: ['validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
