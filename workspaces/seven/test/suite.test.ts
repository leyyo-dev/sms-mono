import { SmsSeven } from '@leyyo/sms-seven';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { codeOf, KEYS, sentOf } from './seven-api.ts';

/** seven.io's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: codeOf('900'),
  quota: codeOf('500'),
  timeout: 'hang',
  rejected: codeOf('305'),
  'invalid-number': codeOf('202'),
  provider: codeOf('600'),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of seven.io's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSeven.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The SMS endpoint has no templates.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
