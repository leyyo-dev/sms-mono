import { SmsKaleyra } from '@leyyo/sms-kaleyra';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './kaleyra-api.ts';

/** Kaleyra's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401),
  quota: errorOf(401, 'E110'),
  timeout: 'hang',
  rejected: errorOf(400, 'E413'),
  'invalid-number': errorOf(400, 'E907'),
  provider: errorOf(500),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Kaleyra's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsKaleyra.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API has no validity; templates go to the IN pod only.
    refuses: ['validity', 'template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
