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
  SmsTimeoutError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
} from '@leyyo/sms';
import {
  SMS_MITTO_BASE_URL,
  SMS_MITTO_CONFIG,
  SmsMitto,
  SmsMittoConfig,
  type SmsMittoOptions,
} from '@leyyo/sms-mitto';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, codeOf, errorOf, invalidToOf, KEYS, sentOf } from './mitto-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Mitto connection to the fake, open. */
async function connected(extra: Partial<SmsMittoOptions> = {}): Promise<SmsMitto> {
  attachFetch();
  const sms = SmsMitto.configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t778] one JSON body per recipient, the key in X-Mitto-API-Key; the message id per result', async () => {
    const before = api.requests().length;
    const sms = await connected({ callbackUrl: 'https://velo.example/sms/mitto?secret=k' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, '/sms');
    assert.equal(first.headers['x-mitto-api-key'], KEYS.apiKey);
    assert.equal(first.headers.authorization, undefined);
    assert.equal(first.headers['correlation-id'], undefined);
    const bodies = requests
      .map((r) => bodyOf(r))
      .sort((a, b) => String(a['to']).localeCompare(String(b['to'])));
    testMatch.same(bodies, [
      {
        from: 'Velo',
        to: '12025550142',
        text: 'Your bike waits at the branch.',
        type: 'GSM',
        reference: 'R-1001',
        callback: 'https://velo.example/sms/mitto?secret=k',
      },
      {
        from: 'Velo',
        to: '447700900123',
        text: 'Your bike waits at the branch.',
        type: 'GSM',
        reference: 'R-1001',
        callback: 'https://velo.example/sms/mitto?secret=k',
      },
    ]);
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.messageId?.startsWith('715118ef') && r.segments === 1));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t779] a UCS-2 text goes as Unicode, the validity in minutes rounded up, a number sender without its plus', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({
      from: '+447700900100',
      to: '+12025550142',
      text: 'Bisikletiniz şubede sizi bekliyor 🚲',
      validityMs: 90_500,
    });
    testMatch.same(bodyOf(api.requests()[before] ?? assert.fail('no request')), {
      from: '447700900100',
      to: '12025550142',
      text: 'Bisikletiniz şubede sizi bekliyor 🚲',
      type: 'Unicode',
      validity: 2,
    });
  });

  test('[sms-t780] refused before the call: a template, a scheduled send, no sender, a sender too short', async () => {
    const sms = await connected();
    const none = SmsMitto.named('no-from')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await none.connect();
    const before = api.requests().length;
    const cases: [string, SmsMitto, Parameters<SmsMitto['send']>[0]][] = [
      ['template', sms, { to: '+12025550142', template: { id: 'rental' } }],
      [
        'send-at',
        sms,
        { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 60 * 60 * 1000) },
      ],
      ['from', none, { to: '+12025550142', text: 'Hi' }],
      ['from', sms, { from: 'VA', to: '+12025550142', text: 'Hi' }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t781] a refused number is a refused result with its code; the others are sent', async () => {
    const sms = await connected();
    api.next.push(invalidToOf());
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'mitto-8' },
    );
  });
});

describe('errors', () => {
  test('[sms-t782] the responseCode of Mitto first, also inside a 200, then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof codeOf>, SmsErrorClass][] = [
      [codeOf(1, 'Internal error'), SmsProviderError],
      [codeOf(2, 'Invalid type'), SmsRejectedError],
      [codeOf(3, 'Empty message'), SmsRejectedError],
      [codeOf(4, 'Message text is invalid'), SmsRejectedError],
      [codeOf(6, 'Invalid sender'), SmsRejectedError],
      [codeOf(7, 'Empty receiver'), SmsInvalidNumberError],
      [codeOf(8, 'Invalid receiver', 400), SmsInvalidNumberError],
      [codeOf(99, 'Something new'), SmsProviderError],
      [errorOf(401, 'Unauthorized'), SmsAuthenticationError],
      [errorOf(403, 'Forbidden'), SmsAuthenticationError],
      [errorOf(400, 'Bad request'), SmsRejectedError],
      [errorOf(429, 'Too many requests'), SmsQuotaError],
      [errorOf(500, 'Internal server error'), SmsProviderError],
      [errorOf(502, 'Bad Gateway'), SmsUnavailableError],
      [errorOf(503, 'Service Unavailable'), SmsUnavailableError],
      [errorOf(504, 'Gateway Timeout'), SmsTimeoutError],
      [{ status: 200, body: { responseCode: 0, responseText: 'SMS sent' } }, SmsProviderError],
    ];
    for (const [answer, cls] of cases) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${String(e)}`);
    }
  });

  test('[sms-t783] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t784] no API key stops the connect', async () => {
    attachFetch();
    const none = SmsMitto.named('none').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.mitto.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t785] the config and the default address', () => {
    assert.equal(SMS_MITTO_CONFIG, 'leyyo.sms.mitto.SmsMittoConfig');
    assert.equal(SMS_MITTO_BASE_URL, 'https://rest.mittoapi.com');
    assert.equal(typeof SmsMittoConfig, 'function');
  });
});
