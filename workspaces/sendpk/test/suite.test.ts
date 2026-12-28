import { SmsSendpk } from '@leyyo/sms-sendpk';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { KEYS, lineOf, sentOf } from './sendpk-api.ts';

/** SendPK's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: lineOf('1'),
  quota: lineOf('8'),
  timeout: 'hang',
  rejected: lineOf('9'),
  'invalid-number': lineOf('7'),
  provider: lineOf('99'),
  unavailable: lineOf('Service Unavailable', 503),
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of SendPK's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSendpk.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    template: { id: '482', data: { branch: 'Kadıköy' } },
    // Only approved templates, sent at once.
    refuses: ['text', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
