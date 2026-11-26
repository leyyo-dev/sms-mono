import { SmsAws } from '@leyyo/sms-aws';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './aws-api.ts';

/** The answer of the API for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(400, 'AccessDeniedException', { Reason: 'ACCOUNT_DISABLED' }),
  quota: errorOf(400, 'ThrottlingException'),
  timeout: 'hang',
  rejected: errorOf(400, 'ConflictException', { Reason: 'DESTINATION_PHONE_NUMBER_OPTED_OUT' }),
  'invalid-number': errorOf(400, 'ValidationException', {
    Reason: 'FIELD_VALIDATION_FAILED',
    Fields: [{ Name: 'DestinationPhoneNumber', Message: 'Invalid phone number' }],
  }),
  provider: errorOf(500, 'InternalServerException'),
  unavailable: errorOf(503, 'ServiceUnavailable'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of the API of AWS End User Messaging SMS.
smsSuite(1, async () => {
  const sms = SmsAws.create('suite')
    .configure({
      region: 'eu-west-1',
      ...KEYS,
      endpoint: api.url(),
      from: 'Velo',
      callTimeoutMs: 1000,
    })
    .attach();
  await sms.connect();
  return {
    sms,
    // SendTextMessage has neither templates nor scheduling.
    refuses: ['template', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
