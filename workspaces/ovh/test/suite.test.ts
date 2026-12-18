import { SmsOvh } from '@leyyo/sms-ovh';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS } from './ovh-api.ts';

/** OVHcloud's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(400, 'INVALID_SIGNATURE'),
  quota: errorOf(429),
  timeout: 'hang',
  rejected: errorOf(400),
  'invalid-number': {
    status: 200,
    body: { ids: [], validReceivers: [], invalidReceivers: ['+447700900123'] },
  },
  provider: errorOf(500),
  unavailable: errorOf(503),
};

const api = useFakeApi((request) => answerOf(request, api.delivered));

// The behaviour of every driver, against a fake of OVHcloud's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsOvh.create('suite')
    .configure({ ...KEYS, baseUrl: `${api.url()}/1.0`, from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS API sends a text; OVHcloud keeps no templates.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
