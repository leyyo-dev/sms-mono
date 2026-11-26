import { SmsMutlucell } from '@leyyo/sms-mutlucell';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { KEYS, RECIPIENTS, sentOf, textOf } from './mutlucell-api.ts';

/** The gateway's answer for each failure the suite asks for; none for an invalid number. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer | undefined>> = {
  authentication: textOf('23'),
  quota: textOf('22'),
  timeout: 'hang',
  rejected: textOf('20'),
  // The gateway drops invalid numbers itself and says nothing of them.
  'invalid-number': undefined,
  provider: textOf('99'),
  unavailable: textOf('25'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Mutlucell's XML gateway.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsMutlucell.create('suite')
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
