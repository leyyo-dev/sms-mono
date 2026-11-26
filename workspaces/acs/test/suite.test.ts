import { SmsAcs } from '@leyyo/sms-acs';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { acsErrorOf, answerOf, connectionStringOf, itemOf, sentOf } from './acs-api.ts';

/** ACS's answer for each failure the suite asks for (the suite sends to one recipient). */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: acsErrorOf(401, 'Unauthorized'),
  quota: acsErrorOf(429, 'TooManyRequests'),
  timeout: 'hang',
  rejected: acsErrorOf(400, 'BadRequest'),
  'invalid-number': answerOf([itemOf('+447700900123', 400, 'Invalid To phone number format.')]),
  provider: acsErrorOf(500, 'InternalServerError'),
  unavailable: acsErrorOf(503, 'ServiceUnavailable'),
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of the SMS API of ACS (access key).
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsAcs.create('suite')
    .configure({
      connectionString: connectionStringOf(api.url()),
      from: 'Velo',
      callTimeoutMs: 1000,
    })
    .attach();
  await sms.connect();
  return {
    sms,
    // No templates, no scheduling, no validity in the SMS API.
    refuses: ['template', 'send-at', 'validity'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
