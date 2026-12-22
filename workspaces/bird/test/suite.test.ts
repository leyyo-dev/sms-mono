import { SmsBird } from '@leyyo/sms-bird';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './bird-api.ts';

/** Bird's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'auth_error', 'E02001'),
  quota: errorOf(402, 'billing_error', 'E07001', 'WalletInsufficientBalance'),
  timeout: 'hang',
  rejected: errorOf(422, 'delivery_error', 'E12077', 'SMSRecipientSuppressed'),
  'invalid-number': errorOf(422, 'delivery_error', 'E12087', 'SMSInvalidRecipient'),
  provider: errorOf(500, 'internal_error', 'E01000'),
  unavailable: errorOf(503, 'service_unavailable_error', 'E12000', 'SMSBackendUnavailable'),
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of the SMS API of the Bird platform.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsBird.create('suite')
    .configure({
      ...KEYS,
      baseUrl: api.url(),
      from: 'Velo',
      category: 'transactional',
      callTimeoutMs: 1000,
    })
    .attach();
  await sms.connect();
  return {
    sms,
    // `scheduled_at` is a preview field Bird answers 422 to.
    refuses: ['send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
