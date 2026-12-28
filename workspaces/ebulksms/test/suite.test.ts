import { SmsEbulksms } from '@leyyo/sms-ebulksms';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, KEYS, sentOf } from './ebulksms-api.ts';

/** EbulkSMS's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: answerOf('AUTH_FAILURE'),
  quota: answerOf('INSUFFICIENT_CREDIT'),
  timeout: 'hang',
  rejected: answerOf('INVALID_MESSAGE'),
  'invalid-number': answerOf('INVALID_RECIPIENT'),
  provider: answerOf('UNKNOWN_ERROR'),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of EbulkSMS's JSON API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsEbulksms.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // Nigerian numbers; these are made up.
    recipients: ['+234 800 000 0001', '+2348000000002', '+234 (800) 000-0003'],
    // One text, sent at once.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
