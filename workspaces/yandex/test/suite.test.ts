import { SmsYandex } from '@leyyo/sms-yandex';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, NUMBERS, sentOf } from './yandex-api.ts';

/** Cloud Notification Service's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(403, 'AuthorizationError', 'Unauthenticated'),
  quota: errorOf(429, 'ThrottlingException', 'TooManyRequests'),
  timeout: 'hang',
  rejected: errorOf(400, 'InvalidParameter', 'SMSBodyWithMixedWords'),
  'invalid-number': errorOf(400, 'UserError', 'InvalidPhoneNumberRegion'),
  provider: { status: 500, body: '' },
  unavailable: { status: 503, body: '' },
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Cloud Notification Service's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsYandex.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The service sends to Russian numbers only.
    recipients: NUMBERS,
    // Its templates are registered texts; Publish has no send time and no validity.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
