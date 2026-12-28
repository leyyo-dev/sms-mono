import { SmsSmsir } from '@leyyo/sms-smsir';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, KEYS, sentOf } from './smsir-api.ts';

/** SMS.ir's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: answerOf(10, null, 401),
  quota: answerOf(102),
  timeout: 'hang',
  rejected: answerOf(117),
  'invalid-number': answerOf(104),
  provider: answerOf(0, null, 500),
  unavailable: { status: 503 },
};

const api = useFakeApi((request) => sentOf(request));

// The behaviour of every driver, against a fake of SMS.ir's REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsir.create('suite')
    .configure({ ...KEYS, baseUrl: `${api.url()}/v1`, callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // Obviously made-up numbers of Iran, the only country the API sends to.
    recipients: ['+98 912 000 0001', '+989120000002', '+98 (912) 000-0003'],
    // The sender is the line of the connection, a template takes a number, and there is no validity.
    refuses: ['from', 'template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
