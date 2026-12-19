import { SmsTyntec } from '@leyyo/sms-tyntec';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { KEYS, problemOf, sentOf } from './tyntec-api.ts';

/** tyntec's answer for each failure the suite asks for; none for a refused number. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer | undefined>> = {
  authentication: problemOf(401, 'Unauthorized'),
  quota: problemOf(429, 'Too Many Requests'),
  timeout: 'hang',
  rejected: problemOf(400, 'The given data were not parsable.', 'DataNotParseable'),
  // tyntec documents no problem type that names a refused number.
  'invalid-number': undefined,
  provider: problemOf(500, 'Something went wrong. :-('),
  unavailable: problemOf(503, 'Service Unavailable'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of tyntec's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsTyntec.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS API has no templates.
    refuses: ['template'],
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
