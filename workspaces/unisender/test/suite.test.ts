import { SmsUnisender } from '@leyyo/sms-unisender';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './unisender-api.ts';

/** Unisender's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf('invalid_api_key'),
  quota: errorOf('not_enough_money'),
  timeout: 'hang',
  rejected: errorOf('invalid_arg'),
  'invalid-number': errorOf('dest_invalid'),
  provider: errorOf('unspecified'),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(sentOf);

// The behaviour of every driver, against a fake of Unisender's HTTP API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsUnisender.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // `sendSms` takes a text, now, and nothing else.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
