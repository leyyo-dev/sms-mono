import { SmsIletimerkezi } from '@leyyo/sms-iletimerkezi';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, KEYS } from './iletimerkezi-api.ts';

/** iletiMerkezi's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401),
  quota: errorOf(402),
  timeout: 'hang',
  rejected: errorOf(451),
  'invalid-number': errorOf(452),
  provider: errorOf(500),
  unavailable: errorOf(503),
};

const api = useFakeApi((request) => answerOf(request, api.delivered));

// The behaviour of every driver, against a fake of iletiMerkezi's REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsIletimerkezi.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // No templates; send-sms has no validity.
    refuses: ['template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
