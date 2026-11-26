import { SmsHuawei } from '@leyyo/sms-huawei';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { CHANNEL, errorOf, KEYS, sentOf, statusOf } from './huawei-api.ts';

/** The first number of the suite. */
const FIRST = '+447700900123';

/** Huawei's answer for each failure the suite asks for; MSGSMS has no code of a bad number. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer | undefined>> = {
  authentication: errorOf(401, 'E000101'),
  quota: errorOf(403, 'E000623'),
  timeout: 'hang',
  rejected: statusOf(FIRST, 'E200028'),
  'invalid-number': undefined,
  provider: { status: 500, body: 'Internal Server Error' },
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi((request) => sentOf(request, api.delivered));

// The behaviour of every driver, against a fake of Huawei Cloud MSGSMS.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsHuawei.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), channel: CHANNEL, callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // MSGSMS sends approved templates only, from the connection's channel, without a schedule or a
    // validity.
    refuses: ['from', 'text', 'send-at', 'validity'],
    template: { id: 'b3fa4c8e5d7a41f6a8b2c9d0e1f2a3b4', data: { '1': '4821', '2': 'Kadıköy' } },
    failNext: (failure) => {
      const answer = FAILURES[failure];
      if (answer === undefined) {
        return false;
      }
      api.next.push(answer);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
