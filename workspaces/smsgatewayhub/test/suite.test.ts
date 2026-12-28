import { SmsSmsgatewayhub } from '@leyyo/sms-smsgatewayhub';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, KEYS, sentOf } from './smsgatewayhub-api.ts';

/** SMSGatewayHub's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: answerOf('007'),
  quota: answerOf('021'),
  timeout: 'hang',
  rejected: answerOf('024'),
  'invalid-number': answerOf('013'),
  provider: answerOf('006'),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of SMSGatewayHub's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsSmsgatewayhub.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'VELOIN', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // A text, now: the JSON send documents neither a time nor a validity.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
