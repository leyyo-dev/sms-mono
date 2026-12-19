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
  SMS_SEVEN_BASE_URL,
  SMS_SEVEN_CONFIG,
  SMS_SEVEN_REPORT_TOLERANCE_MS,
  SmsSeven,
  SmsSevenConfig,
  type SmsSevenOptions,
} from '@leyyo/sms-seven';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { balanceOf, codeOf, formOf, jsonCodeOf, KEYS, sentOf } from './seven-api.ts';

/** The errors the fake answers for the recipients of the next send. */
let errors: (string | null)[] = [];

const api = useFakeApi((request) =>
  request.path === '/api/balance'
    ? balanceOf()
    : sentOf(request, api.delivered, { errors, parts: 2 }),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  errors = [];
});

/** A seven.io connection to the fake, open. */
async function connected(extra: Partial<SmsSevenOptions> = {}): Promise<SmsSeven> {
  attachFetch();
  const sms = SmsSeven.configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t841] one form to every recipient, the key in X-Api-Key; ids and parts per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const soon = new Date(Math.floor(Date.now() / 1000) * 1000 + 60 * 60 * 1000);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      sendAt: soon,
      validityMs: 2 * 60 * 60 * 1000,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/api/sms');
    assert.equal(request.headers['x-api-key'], KEYS.apiKey);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers.accept, 'application/json');
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(
      String(request.headers['content-type']).startsWith('application/x-www-form-urlencoded'),
    );
    testMatch.same(formOf(request), {
      to: '+12025550142,+447700900123',
      text: 'Your bike waits at the branch.',
      from: 'Velo',
      delay: String(soon.getTime() / 1000),
      ttl: '120',
      foreign_id: 'R-1001',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('77')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t842] only the given fields; a numeric sender as given; a validity under a minute is one minute', async () => {
    const sms = await connected({ from: '+12025550100' });
    const before = api.requests().length;
    await sms.send({ to: '+12025550142', text: 'Hi' });
    await sms.send({ to: '+12025550142', text: 'Hi', validityMs: 1000 });
    const [short, brief] = api.requests().slice(before);
    testMatch.same(formOf(short), { to: '+12025550142', text: 'Hi', from: '+12025550100' });
    assert.equal(formOf(brief)['ttl'], '1');
  });

  test('[sms-t843] a recipient answered with an error (code 101) is a refused result', async () => {
    const sms = await connected();
    errors = [null, '202', '407004'];
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123', '+447700900789'],
      text: 'Hi',
    });
    assert.equal(sent.results.length, 3);
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+447700900123', '+447700900789']);
    testMatch.same(
      sent.results.map((r) => r.reason ?? null),
      [null, '202', '407004'],
    );
  });

  test('[sms-t844] every recipient refused: the class of the first code', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['202', SmsInvalidNumberError],
      ['407003', SmsRejectedError],
      ['403', SmsQuotaError],
      ['600', SmsProviderError],
      ['4242', SmsRejectedError],
    ];
    for (const [code, cls] of cases) {
      errors = [code];
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${code}: ${String(e)}`);
      assert.equal(e.params['reason'], code);
    }
  });

  test('[sms-t845] refused before the call: a template, a reference foreign_id cannot carry', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsSeven['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['reference', { to: '+12025550142', text: 'Hi', reference: 'R 1001' }],
      ['reference', { to: '+12025550142', text: 'Hi', reference: 'r'.repeat(65) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    // 64 characters of a-z A-Z 0-9 . - _ @ go.
    await sms.send({ to: '+12025550142', text: 'Hi', reference: `a.b-c_d@${'r'.repeat(56)}` });
  });
});

describe('errors', () => {
  test('[sms-t846] the return codes of seven.io first (also in a 200, as text or JSON), then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof codeOf>, SmsErrorClass][] = [
      [codeOf('900'), SmsAuthenticationError],
      [codeOf('901'), SmsAuthenticationError],
      [codeOf('902'), SmsAuthenticationError],
      [codeOf('903'), SmsAuthenticationError],
      [codeOf('202'), SmsInvalidNumberError],
      [codeOf('201'), SmsRejectedError],
      [codeOf('305'), SmsRejectedError],
      [codeOf('401'), SmsRejectedError],
      [codeOf('402'), SmsRejectedError],
      [codeOf('500'), SmsQuotaError],
      [codeOf('501'), SmsQuotaError],
      [jsonCodeOf('500'), SmsQuotaError],
      [jsonCodeOf('900'), SmsAuthenticationError],
      [codeOf('600'), SmsProviderError],
      [codeOf('4242'), SmsProviderError],
      [codeOf('900', 401), SmsAuthenticationError],
      [{ status: 400, body: 'Bad Request' }, SmsRejectedError],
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
    api.next.push({ status: 200, body: { success: '100' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t847] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t848] no API key stops the connect', async () => {
    attachFetch();
    const sms = SmsSeven.named('no-key').configure({ apiKey: '', baseUrl: api.url() }).attach();
    assert.equal(await testTool.rejectionCodeOf(sms.connect()), 'leyyo.sms.seven.missing-api-key');
  });

  test('[sms-t849] ping reads the balance with the key; a refused key fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/api/balance');
    assert.equal(request.headers['x-api-key'], KEYS.apiKey);
    api.next.push({ status: 200, body: { amount: 500, currency: 'EUR' } });
    await sms.ping();
    api.next.push(codeOf('900'));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 401, body: 'Unauthorized' });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t850] the config, the address and the tolerance of the webhooks', () => {
    assert.equal(SMS_SEVEN_CONFIG, 'leyyo.sms.seven.SmsSevenConfig');
    assert.equal(typeof SmsSevenConfig, 'function');
    assert.equal(SMS_SEVEN_BASE_URL, 'https://gateway.seven.io');
    assert.equal(SMS_SEVEN_REPORT_TOLERANCE_MS, 30_000);
  });
});
