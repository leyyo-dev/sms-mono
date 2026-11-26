import { SmsTencent } from '@leyyo/sms-tencent';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf, statusOf } from './tencent-api.ts';

/** The first number of the suite, as Tencent answers it. */
const FIRST = '+447700900123';

/** Tencent's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf('AuthFailure.SignatureFailure'),
  quota: statusOf(FIRST, 'LimitExceeded.PhoneNumberDailyLimit'),
  timeout: 'hang',
  rejected: statusOf(FIRST, 'FailedOperation.PhoneNumberInBlacklist'),
  'invalid-number': statusOf(FIRST, 'InvalidParameterValue.IncorrectPhoneNumber'),
  provider: errorOf('InternalError.OtherError'),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Tencent Cloud SMS's API 3.0.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsTencent.create('suite')
    .configure({
      ...KEYS,
      region: 'ap-singapore',
      endpoint: api.url(),
      from: 'Velo',
      callTimeoutMs: 1000,
    })
    .attach();
  await sms.connect();
  return {
    sms,
    // Tencent sends approved templates only, without a schedule or a validity.
    refuses: ['text', 'send-at', 'validity'],
    template: { id: '1234567', data: { '1': '4821', '2': 'Kadıköy' } },
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
