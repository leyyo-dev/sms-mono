import { SmsMitto } from '@leyyo/sms-mitto';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { codeOf, errorOf, invalidToOf, KEYS, sentOf } from './mitto-api.ts';

/** Mitto's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'Unauthorized'),
  quota: errorOf(429, 'Too many requests'),
  timeout: 'hang',
  rejected: codeOf(4, 'Message text is invalid'),
  'invalid-number': invalidToOf(),
  provider: codeOf(1, 'Internal error'),
  unavailable: errorOf(503, 'Service Unavailable'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Mitto's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsMitto.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS API has no templates and no scheduling.
    refuses: ['template', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
