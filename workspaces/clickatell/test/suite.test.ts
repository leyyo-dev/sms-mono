import { SmsClickatell } from '@leyyo/sms-clickatell';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { BALANCE, errorOf, KEYS, rejectedOf, sentOf } from './clickatell-api.ts';

/** Clickatell's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 1),
  quota: rejectedOf(20),
  timeout: 'hang',
  rejected: errorOf(400, 21),
  'invalid-number': rejectedOf(25),
  provider: errorOf(500, 18),
  unavailable: errorOf(503, 19),
};

const api = useFakeApi((request) =>
  request.method === 'GET' ? BALANCE : sentOf(request, api.delivered),
);

// The behaviour of every driver, against a fake of Clickatell's One API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsClickatell.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: '+12025550100', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // `from` is a two-way number of the integration.
    from: '+12025550100',
    // The One API's templates are WhatsApp's.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
