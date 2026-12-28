import { SmsAspsms } from '@leyyo/sms-aspsms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { KEYS, statusOf } from './aspsms-api.ts';

/** ASPSMS's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: statusOf(3),
  quota: statusOf(5),
  timeout: 'hang',
  rejected: statusOf(10),
  'invalid-number': statusOf(20),
  provider: statusOf(7),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(() => statusOf(1));

// The behaviour of every driver, against a fake of ASPSMS's JSON API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsAspsms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The JSON API has no templates, and a text message no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
