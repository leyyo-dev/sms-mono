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
  SMS_SMSGLOBAL_BASE_URL,
  SMS_SMSGLOBAL_CONFIG,
  SmsSmsglobal,
  SmsSmsglobalConfig,
  type SmsSmsglobalOptions,
} from '@leyyo/sms-smsglobal';
import { attachFetch, useFakeApi } from './fake-api.ts';
import {
  answerOf,
  balanceOf,
  errorOf,
  KEYS,
  macFieldsOf,
  macOf,
  messagesOf,
} from './smsglobal-api.ts';

/** The destinations the fake refuses in the next answers, with their `errorCode`. */
let refused: Record<string, number> = {};

const api = useFakeApi((request) => answerOf(request, api.delivered, refused));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  refused = {};
});

/** An SMSGlobal connection to the fake, open. */
async function connected(extra: Partial<SmsSmsglobalOptions> = {}): Promise<SmsSmsglobal> {
  attachFetch();
  const sms = SmsSmsglobal.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t960] one signed call, a message per recipient; the outgoing ids', async () => {
    const sms = await connected({ notifyUrl: 'https://velo.example/sms/smsglobal?secret=k' });
    const before = api.requests().length;
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v2/sms');
    const mac = macFieldsOf(request);
    assert.match(
      String(request.headers.authorization),
      /^MAC id="velo-api-key", ts="\d+", nonce="[0-9a-f]{32}", mac="/,
    );
    assert.equal(mac['mac'], macOf(request, api.url()));
    assert.ok(Math.abs(Number(mac['ts']) - Date.now() / 1000) <= 5);
    assert.equal(request.headers['correlation-id'], undefined);
    // The reference and the tags have no field.
    testMatch.same(messagesOf(request), [
      {
        destination: '12025550142',
        message: 'Your bike waits at the branch.',
        origin: 'Velo',
        notifyUrl: 'https://velo.example/sms/smsglobal?secret=k',
      },
      {
        destination: '447700900123',
        message: 'Your bike waits at the branch.',
        origin: 'Velo',
        notifyUrl: 'https://velo.example/sms/smsglobal?secret=k',
      },
    ]);
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 1 && /^\d+$/.test(r.messageId ?? '')));
    assert.notEqual(sent.results[0]?.messageId, sent.results[1]?.messageId);
    // Each signature is fresh.
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const [second] = api.requests().slice(before + 1);
    assert.notEqual(macFieldsOf(second ?? request)['nonce'], mac['nonce']);
  });

  test('[sms-t961] a number as origin, the schedule and the expiry in UTC; no origin without a sender', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    await sms.send({
      to: '+12025550142',
      text: 'Hi',
      from: '+12025550100',
      sendAt: new Date('2099-01-02T03:04:05.678Z'),
      validityMs: 3_600_000,
    });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const [scheduled, plain] = api.requests().slice(before);
    assert.equal(scheduled?.path, '/v2/sms');
    testMatch.same(messagesOf(scheduled), [
      {
        destination: '12025550142',
        message: 'Hi',
        origin: '12025550100',
        scheduledDateTime: '2099-01-02 03:04:05',
        expiryDateTime: '2099-01-02 04:04:05',
      },
    ]);
    testMatch.same(messagesOf(plain), [{ destination: '12025550142', message: 'Hi' }]);
  });

  test('[sms-t962] a refused part is a refused result with its errorCode; every one refused fails by the code', async () => {
    const sms = await connected();
    refused = { '12025550142': 104 };
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    testMatch.same(sent.accepted, ['+447700900123']);
    testMatch.same(sent.refused, ['+12025550142']);
    assert.equal(sent.results[0]?.reason, '104');
    const cases: [number, SmsErrorClass][] = [
      [88, SmsQuotaError],
      [102, SmsInvalidNumberError],
      [103, SmsInvalidNumberError],
      [104, SmsRejectedError],
      [1058, SmsQuotaError],
      [1059, SmsRejectedError],
      [9999, SmsRejectedError],
    ];
    for (const [code, cls] of cases) {
      refused = { '12025550142': code };
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
      assert.equal(e.params['reason'], String(code));
    }
  });

  test('[sms-t963] refused before the call: a template, a sender SMSGlobal cannot show', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsSmsglobal['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['from', { to: '+12025550142', text: 'Hi', from: 'Velo Bike' }],
      ['from', { to: '+12025550142', text: 'Hi', from: 'VB' }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[sms-t964] the status of the answer; an answer without messages', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(400), SmsRejectedError],
      [errorOf(401), SmsAuthenticationError],
      [errorOf(402), SmsQuotaError],
      [errorOf(403), SmsAuthenticationError],
      [errorOf(404), SmsRejectedError],
      [errorOf(429), SmsQuotaError],
      [errorOf(500), SmsProviderError],
      [errorOf(503), SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(reply.status)}: ${String(e)}`);
    }
    api.next.push({ status: 200, body: { messages: [] } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t965] a server nothing listens on fails the send as unavailable', async () => {
    attachFetch();
    const sms = SmsSmsglobal.named('nothing')
      .configure({ ...KEYS, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await sms.connect();
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t966] no key or no secret stops the connect', async () => {
    attachFetch();
    for (const [name, missing] of [
      ['no-key', { apiKey: '' }],
      ['no-secret', { apiSecret: '' }],
    ] as const) {
      const sms = SmsSmsglobal.named(name)
        .configure({ ...KEYS, baseUrl: api.url(), ...missing })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.smsglobal.missing-credentials',
      );
    }
  });
});

describe('ping', () => {
  test('[sms-t967] ping asks the credit balance, signed', async () => {
    const sms = await connected();
    const before = api.requests().length;
    api.next.push(balanceOf());
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/v2/user/credit-balance');
    assert.equal(macFieldsOf(request)['mac'], macOf(request, api.url()));
  });
});

describe('package', () => {
  test('[sms-t968] the config and the address of the API', () => {
    assert.equal(SMS_SMSGLOBAL_CONFIG, 'leyyo.sms.smsglobal.SmsSmsglobalConfig');
    assert.equal(typeof SmsSmsglobalConfig, 'function');
    assert.equal(SMS_SMSGLOBAL_BASE_URL, 'https://api.smsglobal.com');
  });
});
