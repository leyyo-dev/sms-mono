import { SmsPrimotexto } from '@leyyo/sms-primotexto';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './primotexto-api.ts';

/** Primotexto's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401 },
  quota: errorOf(71),
  timeout: 'hang',
  rejected: errorOf(32),
  'invalid-number': errorOf(11),
  provider: { status: 500 },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Primotexto's REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsPrimotexto.create('suite')
    .configure({
      ...KEYS,
      baseUrl: api.url(),
      from: 'Velo',
      callTimeoutMs: 1000,
      // The suite sends a text outside GSM-7.
      shouldReplaceChars: true,
    })
    .attach();
  await sms.connect();
  return {
    sms,
    // A message is a text, and it has no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
