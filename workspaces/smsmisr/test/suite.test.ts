import { SmsSmsmisr } from '@leyyo/sms-smsmisr';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './smsmisr-api.ts';

/** The API's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf('invalid_credentials', 401),
  quota: errorOf('wallet_credit_unavailable', 409),
  timeout: 'hang',
  rejected: errorOf('sms_part_limit', 422),
  'invalid-number': errorOf('sms_invalid_destination', 400),
  provider: errorOf('unexpected', 500),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of the SMS Misr API v2.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsmisr.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // A single message goes at once.
    refuses: ['send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
