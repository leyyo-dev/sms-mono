import { SmsVerimor } from '@leyyo/sms-verimor';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './verimor-api.ts';

/** Verimor's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'Geçersiz kullanıcı adı/şifre'),
  quota: errorOf(400, 'INSUFFICIENT_CREDITS'),
  timeout: 'hang',
  rejected: errorOf(400, 'FORBIDDEN_MESSAGE'),
  'invalid-number': errorOf(400, 'INVALID_DESTINATION_ADDRESS'),
  provider: errorOf(500, 'Internal Server Error'),
  unavailable: errorOf(503, 'Service Unavailable'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Verimor's SMS API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsVerimor.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // No templates.
    refuses: ['template'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
