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
  SMS_SMSRU_BASE_URL,
  SMS_SMSRU_CONFIG,
  SMS_SMSRU_MAX_RECIPIENTS,
  SmsSmsru,
  SmsSmsruConfig,
  type SmsSmsruOptions,
} from '@leyyo/sms-smsru';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { checkedOf, errorOf, formOf, KEYS, sentOf } from './smsru-api.ts';

/** The errors the fake answers for the recipients of the next send. */
let errors: (number | null)[] = [];
/** The numbers the fake leaves out of its next answer. */
let left: string[] = [];

const api = useFakeApi((request) =>
  request.path === '/auth/check' ? checkedOf() : sentOf(request, api.delivered, { errors, left }),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  errors = [];
  left = [];
});

/** An SMS.ru connection to the fake, open. */
async function connected(extra: Partial<SmsSmsruOptions> = {}): Promise<SmsSmsru> {
  attachFetch();
  const sms = SmsSmsru.configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t870] one form to every recipient, the api_id in the body, never in the address; an id per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const soon = new Date(Math.floor(Date.now() / 1000) * 1000 + 60 * 60 * 1000);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      sendAt: soon,
      validityMs: 90 * 60 * 1000 + 1,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/sms/send');
    assert.ok(!request.url.includes(KEYS.apiId));
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(
      String(request.headers['content-type']).startsWith('application/x-www-form-urlencoded'),
    );
    testMatch.same(formOf(request), {
      api_id: KEYS.apiId,
      json: '1',
      to: '12025550142,447700900123',
      msg: 'Your bike waits at the branch.',
      from: 'Velo',
      time: String(soon.getTime() / 1000),
      ttl: '91',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => /^\d{6}-\d{8}$/.test(r.messageId ?? '')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t871] only the given fields; a numeric sender loses its +', async () => {
    const sms = await connected({ from: '+12025550100' });
    const before = api.requests().length;
    const sent = await sms.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    const [request] = api.requests().slice(before);
    testMatch.same(formOf(request), {
      api_id: KEYS.apiId,
      json: '1',
      to: '12025550142',
      msg: 'Hi',
      from: '12025550100',
    });
  });

  test('[sms-t872] a recipient with an ERROR or left out of the answer is a refused result', async () => {
    const sms = await connected();
    errors = [null, 207];
    left = ['447700900789'];
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123', '+447700900789'],
      text: 'Hi',
    });
    assert.equal(sent.results.length, 3);
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+447700900123', '+447700900789']);
    testMatch.same(
      sent.results.map((r) => r.reason ?? null),
      [null, '207', '202'],
    );
  });

  test('[sms-t873] every recipient refused: the class of the first code', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [202, SmsInvalidNumberError],
      [207, SmsRejectedError],
      [204, SmsAuthenticationError],
      [230, SmsQuotaError],
      [4242, SmsRejectedError],
    ];
    for (const [code, cls] of cases) {
      errors = [code];
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
      assert.equal(e.params['reason'], String(code));
    }
  });

  test('[sms-t874] refused before the call: a template, a long text, too many recipients, validity, schedule', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_SMSRU_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(4, '0')}`,
    );
    const cases: [string, Parameters<SmsSmsru['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      // 9 parts of 153 GSM-7 characters.
      ['text', { to: '+12025550142', text: 'a'.repeat(153 * 8 + 1) }],
      ['to', { to: many, text: 'Hi' }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 60_000 - 1 }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 1440 * 60_000 + 1 }],
      [
        'send-at',
        { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 61 * 86_400_000) },
      ],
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
  test('[sms-t875] the status_code of SMS.ru first (also in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(200), SmsAuthenticationError],
      [errorOf(301), SmsAuthenticationError],
      [errorOf(221), SmsAuthenticationError],
      [errorOf(201), SmsQuotaError],
      [errorOf(206), SmsQuotaError],
      [errorOf(202), SmsInvalidNumberError],
      [errorOf(216), SmsRejectedError],
      [errorOf(220), SmsUnavailableError],
      [errorOf(500), SmsProviderError],
      [errorOf(4242), SmsProviderError],
      [errorOf(201, 400), SmsQuotaError],
      [errorOf(4242, 400), SmsRejectedError],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    api.next.push({ status: 200, body: { status: 'OK', status_code: 100 } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
    api.next.push({ status: 200, body: '100\n000000-10000000\nbalance=1' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t876] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t877] no api_id stops the connect', async () => {
    attachFetch();
    const sms = SmsSmsru.named('no-api-id').configure({ apiId: ' ', baseUrl: api.url() }).attach();
    assert.equal(await testTool.rejectionCodeOf(sms.connect()), 'leyyo.sms.smsru.missing-api-id');
  });

  test('[sms-t878] ping checks the api_id in the body of auth/check; a refused one fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/auth/check');
    testMatch.same(formOf(request), { api_id: KEYS.apiId, json: '1' });
    api.next.push(errorOf(301));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t879] the config, the address and the recipient limit', () => {
    assert.equal(SMS_SMSRU_CONFIG, 'leyyo.sms.smsru.SmsSmsruConfig');
    assert.equal(typeof SmsSmsruConfig, 'function');
    assert.equal(SMS_SMSRU_BASE_URL, 'https://sms.ru');
    assert.equal(SMS_SMSRU_MAX_RECIPIENTS, 100);
  });
});
