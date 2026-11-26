import { SmsInfobip } from '@leyyo/sms-infobip';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf, serviceErrorOf } from './infobip-api.ts';

/** Infobip's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401),
  quota: serviceErrorOf(429, 'TOO_MANY_REQUESTS'),
  timeout: 'hang',
  rejected: errorOf(400),
  'invalid-number': {
    status: 200,
    body: {
      bulkId: 'bulk-x',
      messages: [
        {
          messageId: 'msg-x',
          status: { groupId: 5, groupName: 'REJECTED', id: 52, name: 'REJECTED_DESTINATION' },
          destination: '447700900123',
        },
      ],
    },
  },
  provider: errorOf(500),
  unavailable: errorOf(503),
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Infobip's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsInfobip.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS API sends a text; no template of the provider.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
