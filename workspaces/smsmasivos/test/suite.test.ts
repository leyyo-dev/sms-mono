import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { SmsSmsmasivos } from '@leyyo/sms-smsmasivos';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './smsmasivos-api.ts';

/** SMS Masivos's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf('auth_05', 401),
  quota: errorOf('sms_07', 402),
  timeout: 'hang',
  rejected: errorOf('sms_02'),
  'invalid-number': errorOf('sms_04'),
  provider: { status: 500, body: 'Internal Server Error' },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of SMS Masivos's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsmasivos.create('suite')
    .configure({
      ...KEYS,
      baseUrl: api.url(),
      from: 'Velo',
      callTimeoutMs: 1000,
      // The suite sends a text of two parts.
      maxTextLength: 1600,
    })
    .attach();
  await sms.connect();
  return {
    sms,
    // Only Mexican numbers; these are made up.
    recipients: ['+52 55 0000 0001', '+525500000002', '+52 (55) 0000-0003'],
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
