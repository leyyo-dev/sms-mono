import { SmsKwtsms } from '@leyyo/sms-kwtsms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS } from './kwtsms-api.ts';

/** kwtSMS's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf('ERR003', 403),
  quota: errorOf('ERR010'),
  timeout: 'hang',
  rejected: errorOf('ERR027', 403),
  'invalid-number': errorOf('ERR025'),
  provider: { status: 500 },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(answerOf);

// The behaviour of every driver, against a fake of kwtSMS's API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsKwtsms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'KWT-SMS', callTimeoutMs: 1000 })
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
