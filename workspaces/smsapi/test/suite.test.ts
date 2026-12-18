import { SmsSmsapi } from '@leyyo/sms-smsapi';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf, unauthorized } from './smsapi-api.ts';

/** SMSAPI's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: unauthorized(),
  quota: errorOf(103),
  timeout: 'hang',
  rejected: errorOf(11),
  'invalid-number': errorOf(13),
  provider: errorOf(201),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of SMSAPI's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsapi.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // SMSAPI's templates take positional values only.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
