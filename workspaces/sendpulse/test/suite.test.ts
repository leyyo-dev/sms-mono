import { SmsSendpulse } from '@leyyo/sms-sendpulse';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf, TOKEN_PATH, tokenOf } from './sendpulse-api.ts';

/**
 * SendPulse's answer for each failure the suite asks for; its docs have no error of their own for
 * a number that is not valid.
 */
const FAILURES: Readonly<Partial<Record<SmsSuiteFailure, FakeAnswer>>> = {
  authentication: { status: 401, body: { error: 'fake' } },
  quota: errorOf(707),
  timeout: 'hang',
  rejected: errorOf(1003),
  provider: { status: 500 },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(
  () => sentOf(api.delivered),
  // The token comes apart, so the failures below reach only the sends.
  (request) => (request.path === TOKEN_PATH ? tokenOf() : undefined),
);

// The behaviour of every driver, against a fake of SendPulse's API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSendpulse.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // A campaign takes a text, no validity, and a send time without a time zone.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      const answer = FAILURES[failure];
      if (answer === undefined) {
        return false;
      }
      api.next.push(answer);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
