import { SmsCm } from '@leyyo/sms-cm';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './cm-api.ts';

/** CM.com's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(400, 101),
  quota: errorOf(400, 102),
  timeout: 'hang',
  rejected: errorOf(400, 202),
  'invalid-number': {
    status: 400,
    body: {
      details: 'Created 0 message(s)',
      errorCode: 201,
      messages: [
        {
          to: '00447700900123',
          status: 'Rejected',
          reference: null,
          parts: 0,
          messageDetails: 'Gsm 00447700900123 is not a number.',
          messageErrorCode: 303,
        },
      ],
    },
  },
  provider: errorOf(500, 999),
  unavailable: { status: 503, body: { details: 'Service unavailable (fake)' } },
};

const api = useFakeApi((request) => sentOf(request));

// The behaviour of every driver, against a fake of CM.com's Business Messaging API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsCm.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS channel sends a text, and the API has no send time.
    refuses: ['template', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
