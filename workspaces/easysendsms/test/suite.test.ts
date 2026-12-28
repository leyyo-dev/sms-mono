import { SmsEasysendsms } from '@leyyo/sms-easysendsms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './easysendsms-api.ts';

/** EasySendSMS's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(4003, 401),
  quota: errorOf(4015, 402),
  timeout: 'hang',
  rejected: errorOf(4014),
  'invalid-number': errorOf(4012),
  provider: errorOf(4008, 500),
  unavailable: errorOf(4009, 503),
};

const api = useFakeApi((request) => sentOf(request));

// The behaviour of every driver, against a fake of EasySendSMS's REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsEasysendsms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API has no templates and no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
