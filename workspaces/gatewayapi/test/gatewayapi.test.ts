import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { provider } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsAuthenticationError,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
} from '@leyyo/sms';
import {
  SMS_GATEWAYAPI_BASE_URL,
  SMS_GATEWAYAPI_BASE_URLS,
  SMS_GATEWAYAPI_CONFIG,
  SMS_GATEWAYAPI_MAX_RECIPIENTS,
  SMS_GATEWAYAPI_MAX_TEXT,
  SmsGatewayapi,
  SmsGatewayapiConfig,
  type SmsGatewayapiOptions,
} from '@leyyo/sms-gatewayapi';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { codeOf, invalidOf, KEYS, messagesOf, sentOf } from './gatewayapi-api.ts';

const api = useFakeApi((request) => sentOf(request));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A GatewayAPI connection to the fake, open. */
async function connected(extra: Partial<SmsGatewayapiOptions> = {}): Promise<SmsGatewayapi> {
  attachFetch();
  const sms = SmsGatewayapi.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t945] one message object per recipient to /mobile/multi, the token in its scheme; the ids', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      validityMs: 90 * 60_000 + 1,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/mobile/multi');
    assert.equal(request.headers.authorization, `Token ${KEYS.token}`);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(request.body, {
      messages: [
        {
          sender: 'Velo',
          recipient: 12025550142,
          message: 'Your bike waits at the branch.',
          reference: 'R-1001',
          // Seconds, rounded up.
          expiration: 'PT5401S',
        },
        {
          sender: 'Velo',
          recipient: 447700900123,
          message: 'Your bike waits at the branch.',
          reference: 'R-1001',
          expiration: 'PT5401S',
        },
      ],
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.equal(sent.results[0]?.messageId, '01JNN696A9E0WS89FPYGT15N00');
    assert.equal(sent.results[1]?.messageId, '01JNN696A9E0WS89FPYGT15N01');
  });

  test('[sms-t946] a phone sender as its digits; answers matched by number; an unanswered recipient is refused', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: '+12025550100' });
    // The answers in another order, the second recipient missing.
    api.next.push({
      status: 202,
      body: {
        responses: [{ msg_id: 'ID-B', recipient: 447700900123, reference: null }],
      },
    });
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    const [message] = messagesOf(api.requests()[before]);
    testMatch.same(message, { sender: '12025550100', recipient: 12025550142, message: 'Hi' });
    testMatch.same(sent.accepted, ['+447700900123']);
    testMatch.same(sent.refused, ['+12025550142']);
    assert.equal(sent.results[0]?.reason, 'not-answered');
    assert.equal(sent.results[1]?.messageId, 'ID-B');
    // An answer without ids fails the send.
    api.next.push({ status: 202, body: { responses: [] } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t947] refused before the call: a template, a long text, a send time, a long validity, too many recipients, no sender', async () => {
    const sms = await connected();
    const noFrom = SmsGatewayapi.named('no-from')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await noFrom.connect();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_GATEWAYAPI_MAX_RECIPIENTS + 1 },
      (_, i) => `+4477009${String(i).padStart(5, '0')}`,
    );
    const cases: [string, SmsGatewayapi, Parameters<SmsGatewayapi['send']>[0]][] = [
      ['template', sms, { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['text', sms, { to: '+12025550142', text: 'a'.repeat(SMS_GATEWAYAPI_MAX_TEXT + 1) }],
      ['send-at', sms, { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 60_000) }],
      ['validity', sms, { to: '+12025550142', text: 'Hi', validityMs: 5 * 86_400_000 + 1 }],
      ['to', sms, { to: many, text: 'Hi' }],
      ['from', noFrom, { to: '+12025550142', text: 'Hi' }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[sms-t948] the codes and the invalid field first, then the status', async () => {
    const sms = await connected();
    const cases: [FakeAnswer, SmsErrorClass][] = [
      [codeOf(401, '0x0229'), SmsAuthenticationError],
      [codeOf(403, '0x0213'), SmsAuthenticationError],
      [codeOf(403, '0x0216'), SmsQuotaError],
      [codeOf(403, '0x022a'), SmsAuthenticationError],
      [codeOf(422, '0x0312'), SmsRejectedError],
      [codeOf(422, '0x0313'), SmsInvalidNumberError],
      [invalidOf('recipient'), SmsInvalidNumberError],
      [invalidOf('sender'), SmsRejectedError],
      [{ status: 400, body: { detail: 'There was an error parsing the body' } }, SmsRejectedError],
      [{ status: 403, body: { detail: 'Not authenticated' } }, SmsAuthenticationError],
      [{ status: 429, body: '' }, SmsQuotaError],
      [{ status: 500, body: '' }, SmsProviderError],
      [{ status: 502, body: '' }, SmsUnavailableError],
      [{ status: 503, body: '' }, SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
    }
  });

  test('[sms-t949] the code, else the invalid field, is the reason', async () => {
    const sms = await connected();
    api.next.push(codeOf(403, '0x0216'));
    const quota = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(quota instanceof SmsQuotaError);
    assert.equal(quota.params['reason'], '0x0216');
    api.next.push(invalidOf('sender'));
    const sender = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(sender instanceof SmsRejectedError);
    assert.equal(sender.params['reason'], 'sender');
  });

  test('[sms-t950] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t951] no token, or an unknown region, stops the connect', async () => {
    attachFetch();
    const noToken = SmsGatewayapi.named('no-token')
      .configure({ token: ' ', baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noToken.connect()),
      'leyyo.sms.gatewayapi.missing-token',
    );
    const region = 'us' as SmsGatewayapiOptions['region'];
    const badRegion = SmsGatewayapi.named('bad-region')
      .configure({ token: KEYS.token, region })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(badRegion.connect()),
      'leyyo.sms.gatewayapi.invalid-region',
    );
  });
});

describe('package', () => {
  test('[sms-t952] the config and the constants', () => {
    assert.equal(SMS_GATEWAYAPI_CONFIG, 'leyyo.sms.gatewayapi.SmsGatewayapiConfig');
    assert.equal(SMS_GATEWAYAPI_BASE_URL, 'https://messaging.gatewayapi.com');
    testMatch.same(SMS_GATEWAYAPI_BASE_URLS, {
      global: 'https://messaging.gatewayapi.com',
      eu: 'https://messaging.gatewayapi.eu',
    });
    assert.equal(SMS_GATEWAYAPI_MAX_RECIPIENTS, 1000);
    assert.equal(SMS_GATEWAYAPI_MAX_TEXT, 39_015);
    assert.equal(typeof SmsGatewayapiConfig, 'function');
  });
});
