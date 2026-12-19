import { SmsBandwidth } from '@leyyo/sms-bandwidth';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf, TOKEN_PATH, tokenOf } from './bandwidth-api.ts';

/** Bandwidth's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'unauthorized'),
  quota: errorOf(429, 'max-message-queue-size-exceeded'),
  timeout: 'hang',
  rejected: errorOf(400, 'request-validation', [
    { fieldName: 'text', description: 'text is too long' },
  ]),
  'invalid-number': errorOf(400, 'request-validation', [
    { fieldName: 'to', description: "'+1' must be a valid E164 telephone number" },
  ]),
  provider: errorOf(500, 'internal-server-error'),
  unavailable: errorOf(503, 'service-unavailable'),
};

const api = useFakeApi(() => sentOf(api.delivered));
// The token endpoint on a server of its own, so the failures above reach only the sends.
const auth = useFakeApi(() => tokenOf('velo-oauth'));

// The behaviour of every driver, against a fake of Bandwidth's Messaging API v2.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsBandwidth.create('suite')
    .configure({
      ...KEYS,
      baseUrl: api.url(),
      tokenUrl: `${auth.url()}${TOKEN_PATH}`,
      from: 'Velo',
      callTimeoutMs: 1000,
    })
    .attach();
  await sms.connect();
  return {
    sms,
    // The Messaging API sends a text; it has no templates and no send time.
    refuses: ['template', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
