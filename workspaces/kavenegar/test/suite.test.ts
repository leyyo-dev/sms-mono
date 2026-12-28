import { SmsKavenegar } from '@leyyo/sms-kavenegar';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, KEYS, sentOf } from './kavenegar-api.ts';

/** Kavenegar's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: answerOf(403),
  quota: answerOf(418),
  timeout: 'hang',
  rejected: answerOf(413),
  'invalid-number': answerOf(411),
  provider: answerOf(402),
  unavailable: answerOf(409),
};

const api = useFakeApi((request) => sentOf(request));

// The behaviour of every driver, against a fake of Kavenegar's REST API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsKavenegar.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // A sender is a line number, a template takes only its tokens, and there is no validity.
    refuses: ['from', 'template', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
