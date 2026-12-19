import { SmsMessente } from '@leyyo/sms-messente';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './messente-api.ts';

/** Messente's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, '103'),
  quota: { status: 429, body: '' },
  timeout: 'hang',
  rejected: errorOf(400, '106', 'payload[messages]'),
  'invalid-number': errorOf(400, '105', 'payload[to]'),
  provider: errorOf(500, '104'),
  unavailable: { status: 503, body: '' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Messente's Omnichannel API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsMessente.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS channel sends a text; Messente's templates belong to other channels.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
