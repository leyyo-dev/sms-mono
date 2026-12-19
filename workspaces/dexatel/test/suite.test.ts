import { SmsDexatel } from '@leyyo/sms-dexatel';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './dexatel-api.ts';

/** Dexatel's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: '' },
  quota: errorOf(400, 1588),
  timeout: 'hang',
  rejected: errorOf(400, 1530),
  'invalid-number': errorOf(400, 1523),
  provider: { status: 500, body: '' },
  unavailable: { status: 503, body: '' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Dexatel's Messages API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsDexatel.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // Templates take positional variables; the API has no send time and no validity.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
