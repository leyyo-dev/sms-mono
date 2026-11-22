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
  SMS_CLICKSEND_BASE_URL,
  SMS_CLICKSEND_CONFIG,
  SmsClicksend,
  SmsClicksendConfig,
  type SmsClicksendOptions,
} from '@leyyo/sms-clicksend';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, KEYS, messagesOf, sentOf } from './clicksend-api.ts';

/** The statuses the fake answers for the messages of the next send. */
let statuses: string[] = [];

const api = useFakeApi((request) => sentOf(request, statuses, 2));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  statuses = [];
});

/** A ClickSend connection to the fake, open. */
async function connected(extra: Partial<SmsClicksendOptions> = {}): Promise<SmsClicksend> {
  attachFetch();
  const sms = SmsClicksend.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t119] one call with a message per recipient, Basic of the account; ids and parts', async () => {
    const before = api.requests().length;
    const sms = await connected({ source: 'velo' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sendAt = new Date(Date.now() + 60 * 60 * 1000 + 500);
    const sent = await sms.send({
      to: ['+12025550142', '+15145550142'],
      text: 'Your bike waits at the branch.',
      sendAt,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v3/sms/send');
    const basic = Buffer.from(`${KEYS.username}:${KEYS.apiKey}`).toString('base64');
    assert.equal(request.headers.authorization, `Basic ${basic}`);
    assert.equal(request.headers['correlation-id'], undefined);
    const schedule = Math.ceil(sendAt.getTime() / 1000);
    testMatch.same(messagesOf(request), [
      {
        source: 'velo',
        from: '+12025550100',
        body: 'Your bike waits at the branch.',
        to: '+12025550142',
        schedule,
        custom_string: 'R-1001',
      },
      {
        source: 'velo',
        from: '+12025550100',
        body: 'Your bike waits at the branch.',
        to: '+15145550142',
        schedule,
        custom_string: 'R-1001',
      },
    ]);
    testMatch.same(sent.accepted, ['+12025550142', '+15145550142']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('1ABC')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t120] a recipient ClickSend refuses is a refused result with its status', async () => {
    const sms = await connected({ from: undefined });
    statuses = ['SUCCESS', 'INVALID_RECIPIENT'];
    const before = api.requests().length;
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    const [request] = api.requests().slice(before);
    // Without a sender, ClickSend's default.
    assert.ok(request !== undefined);
    testMatch.same(messagesOf(request)[0], { body: 'Hi', to: '+12025550142' });
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+15145550142']);
    assert.equal(sent.results[1]?.reason, 'INVALID_RECIPIENT');
  });

  test('[sms-t121] every recipient refused: the class of the first status', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['INSUFFICIENT_CREDIT', SmsQuotaError],
      ['INVALID_RECIPIENT', SmsInvalidNumberError],
      ['COUNTRY_NOT_ENABLED', SmsAuthenticationError],
      ['VELO_UNKNOWN', SmsRejectedError],
    ];
    for (const [status, cls] of cases) {
      statuses = [status, status];
      const e = await testTool.rejectionOf(
        sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' }),
      );
      assert.ok(e instanceof cls, `${status}: ${String(e)}`);
      assert.equal(e.params['reason'], status);
    }
  });

  test('[sms-t122] refused before the call: a template, a validity, too many recipients, a wrong alpha tag', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from({ length: 1001 }, (_, i) => `+1202555${String(i).padStart(4, '0')}`);
    const cases: [string, Parameters<SmsClicksend['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 60_000 }],
      ['to', { to: many, text: 'Hi' }],
      ['from', { from: 'Velo Bikes', to: '+12025550142', text: 'Hi' }],
      ['from', { from: 'VB', to: '+12025550142', text: 'Hi' }],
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
  test('[sms-t123] the codes of ClickSend first, then the status', async () => {
    const sms = await connected();
    const cases: [number, string, SmsErrorClass][] = [
      [401, 'INVALID_CREDENTIALS', SmsAuthenticationError],
      [401, 'MISSING_CREDENTIALS', SmsAuthenticationError],
      [403, 'ACCOUNT_NOT_ACTIVATED', SmsAuthenticationError],
      [400, 'INVALID_SENDER_ID', SmsAuthenticationError],
      [400, 'REGISTRATION_NEEDED', SmsAuthenticationError],
      [400, 'INSUFFICIENT_CREDIT', SmsQuotaError],
      [400, 'THROTTLED', SmsQuotaError],
      [400, 'INVALID_RECIPIENT', SmsInvalidNumberError],
      [400, 'EMPTY_MESSAGE', SmsRejectedError],
      [400, 'TOO_MANY_RECIPIENTS', SmsRejectedError],
      [400, 'INVALID_SCHEDULE', SmsRejectedError],
      [400, 'BAD_REQUEST', SmsRejectedError],
      [403, 'FORBIDDEN', SmsAuthenticationError],
      [429, 'TOO_MANY_REQUESTS', SmsQuotaError],
      [500, 'INTERNAL_ERROR', SmsProviderError],
      [503, 'SERVICE_UNAVAILABLE', SmsUnavailableError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${code}: ${String(e)}`);
    }
  });

  test('[sms-t124] a 200 without messages: its code, else a provider error', async () => {
    const sms = await connected();
    api.next.push({ status: 200, body: { http_code: 200, response_code: 'INSUFFICIENT_CREDIT' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsQuotaError);
    api.next.push({ status: 200, body: { http_code: 200, response_code: 'SUCCESS' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t125] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t126] no API key stops the connect', async () => {
    attachFetch();
    const none = SmsClicksend.named('none')
      .configure({ username: KEYS.username, apiKey: '' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.clicksend.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t127] the config and the default address', () => {
    assert.equal(SMS_CLICKSEND_CONFIG, 'leyyo.sms.clicksend.SmsClicksendConfig');
    assert.equal(SMS_CLICKSEND_BASE_URL, 'https://rest.clicksend.com');
    assert.equal(typeof SmsClicksendConfig, 'function');
  });
});
