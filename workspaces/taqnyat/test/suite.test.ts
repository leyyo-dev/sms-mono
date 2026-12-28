import { SmsTaqnyat } from '@leyyo/sms-taqnyat';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf, unauthorizedOf } from './taqnyat-api.ts';

/** Taqnyat's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: unauthorizedOf(),
  quota: errorOf('Your balance is not enough'),
  timeout: 'hang',
  rejected: errorOf('Message text is not specified'),
  'invalid-number': errorOf('Mobile(s) number(s) is not specified or incorrect'),
  provider: { status: 500, body: 'Internal Server Error' },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Taqnyat's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsTaqnyat.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The request has no validity, and its send time names no time zone.
    refuses: ['send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
