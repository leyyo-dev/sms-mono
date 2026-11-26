import { SmsAlibaba } from '@leyyo/sms-alibaba';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, responseCodeOf, sentOf } from './alibaba-api.ts';

/** Alibaba Cloud's answer for each failure the suite asks for (a text: SendMessageToGlobe). */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(404, 'InvalidAccessKeyId.NotFound'),
  quota: responseCodeOf('QPS_LIMIT_CONTROL'),
  timeout: 'hang',
  rejected: responseCodeOf('SMS_CONTENT_ILLEGAL'),
  'invalid-number': responseCodeOf('MOBILE_NUMBER_ILLEGAL'),
  provider: responseCodeOf('SYSTEM_ERROR'),
  unavailable: errorOf(503, 'ServiceUnavailable'),
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Alibaba Cloud's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsAlibaba.create('suite')
    .configure({
      ...KEYS,
      baseUrl: api.url(),
      signName: 'Velo',
      from: 'Velo',
      callTimeoutMs: 1000,
    })
    .attach();
  await sms.connect();
  return {
    sms,
    // Neither SendSms nor SendMessageToGlobe schedules.
    refuses: ['send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
