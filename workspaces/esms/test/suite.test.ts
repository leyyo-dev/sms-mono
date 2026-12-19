import { SmsEsms } from '@leyyo/sms-esms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { codeOf, KEYS, sentOf, statusOf } from './esms-api.ts';

/** eSMS's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: codeOf('101', { ErrorMessage: 'Authorize Failed' }),
  quota: codeOf('103'),
  timeout: 'hang',
  rejected: codeOf('104', { ErrorMessage: 'Brand name code is not exist' }),
  'invalid-number': codeOf('108'),
  provider: statusOf(500),
  unavailable: statusOf(503),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of eSMS's API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsEsms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // No template ids, no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
