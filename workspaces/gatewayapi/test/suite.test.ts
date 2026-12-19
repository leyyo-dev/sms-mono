import { SmsGatewayapi } from '@leyyo/sms-gatewayapi';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { codeOf, invalidOf, KEYS, sentOf } from './gatewayapi-api.ts';

/** GatewayAPI's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: { status: 403, body: { detail: 'Not authenticated' } },
  quota: codeOf(403, '0x0216'),
  timeout: 'hang',
  rejected: invalidOf('message'),
  'invalid-number': invalidOf('recipient'),
  provider: { status: 500, body: { detail: 'Internal Server Error' } },
  unavailable: { status: 503, body: { detail: 'Service unavailable (fake)' } },
};

const api = useFakeApi((request) => sentOf(request));

// The behaviour of every driver, against a fake of GatewayAPI's Mobile Messaging API.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsGatewayapi.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API sends a text and has no send time.
    refuses: ['template', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
