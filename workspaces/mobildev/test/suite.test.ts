import { SmsMobildev } from '@leyyo/sms-mobildev';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { KEYS, RECIPIENTS, sentOf, textOf } from './mobildev-api.ts';

/** The API's answer for each failure the suite asks for; none for a rejected text or number. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer | undefined>> = {
  authentication: textOf('01'),
  quota: textOf('02'),
  timeout: 'hang',
  // No answer code of Mobildev is known to name a refused text or number.
  rejected: textOf('Bad Request', 400),
  'invalid-number': undefined,
  provider: textOf('11'),
  unavailable: textOf('10'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Mobildev's XML API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsMobildev.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // Turkish numbers only.
    recipients: RECIPIENTS,
    // No templates.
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
