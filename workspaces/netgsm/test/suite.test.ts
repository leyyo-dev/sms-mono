import { SmsNetgsm } from '@leyyo/sms-netgsm';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS } from './netgsm-api.ts';

/** Netgsm's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(403, 'FORBIDDEN', 'account is not activated for this operation'),
  quota: errorOf(429, 'RATE_LIMITED', 'send rate limit exceeded'),
  timeout: 'hang',
  rejected: errorOf(400, 'INVALID_REQUEST', '1 field(s) rejected'),
  'invalid-number': errorOf(422, 'NO_DELIVERABLE_MESSAGES', 'all 1 messages rejected', [
    { index: 0, recipient: '+447700900123', reason: 'NO_INTERNATIONAL_PERMISSION' },
  ]),
  provider: errorOf(500, 'INTERNAL_ERROR', 'internal error'),
  unavailable: errorOf(503, 'SERVICE_UNAVAILABLE'),
};

const api = useFakeApi((request) => answerOf(request, api.delivered));

// The behaviour of every driver, against a fake of Netgsm's SMS API v3.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsNetgsm.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The suite's template id is no number, which Netgsm's template ids are.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
