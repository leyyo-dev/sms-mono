import { SmsSmsglobal } from '@leyyo/sms-smsglobal';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS } from './smsglobal-api.ts';

/** SMSGlobal's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401),
  quota: errorOf(402),
  timeout: 'hang',
  rejected: errorOf(400),
  'invalid-number': {
    status: 200,
    body: {
      messages: [
        { id: 1, outgoing_id: 2, destination: '447700900123', status: 'Failed', errorCode: 102 },
      ],
    },
  },
  provider: errorOf(500),
  unavailable: errorOf(503),
};

const api = useFakeApi((request) => answerOf(request, api.delivered));

// The behaviour of every driver, against a fake of SMSGlobal's REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsglobal.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The REST API sends a text; SMSGlobal keeps no templates for it.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
