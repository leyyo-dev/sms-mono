import { SmsCellsynt } from '@leyyo/sms-cellsynt';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { KEYS, sentOf, textOf } from './cellsynt-api.ts';

/** Cellsynt's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: textOf('Error: Invalid username or password'),
  quota: textOf('Error: Out of credits'),
  timeout: 'hang',
  rejected: textOf('Error: Parameter text must be set'),
  'invalid-number': textOf('Error: Parameter destination has an invalid value'),
  provider: textOf('Internal Server Error', 500),
  unavailable: textOf('Service Unavailable', 503),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Cellsynt's HTTP gateway.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsCellsynt.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // No templates, no scheduled sending.
    refuses: ['template', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
