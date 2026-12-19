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
  SMS_DEXATEL_BASE_URL,
  SMS_DEXATEL_CONFIG,
  SMS_DEXATEL_MAX_TEXT,
  SmsDexatel,
  SmsDexatelConfig,
  type SmsDexatelOptions,
} from '@leyyo/sms-dexatel';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { dataOf, errorOf, KEYS, sentOf } from './dexatel-api.ts';

/** The status the fake answers for the next sends. */
let status = 'enroute';

const api = useFakeApi((request) =>
  request.method === 'GET'
    ? { status: 200, body: { data: [], pagination: { number: 1, size: 1, total: 0 } } }
    : sentOf(request, api.delivered, status, 2),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  status = 'enroute';
});

/** A Dexatel connection to the fake, open. */
async function connected(extra: Partial<SmsDexatelOptions> = {}): Promise<SmsDexatel> {
  attachFetch();
  const sms = SmsDexatel.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t932] one call per recipient on the SMS channel, the key in its header; the ids, parts and the reference as payload', async () => {
    const before = api.requests().length;
    const sms = await connected();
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
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.path, '/v1/messages');
      assert.equal(request.headers['x-dexatel-key'], KEYS.apiKey);
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
    }
    const bodies = requests.map((r) => dataOf(r));
    testMatch.same(
      [...bodies].sort((a, b) => String(a['to']).localeCompare(String(b['to']))),
      ['12025550142', '447700900123'].map((to) => ({
        channel: 'SMS',
        from: 'Velo',
        to: [to],
        text: 'Your bike waits at the branch.',
        number_formatting: false,
        payload: 'R-1001',
      })),
    );
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 2));
    assert.ok(sent.results.every((r) => /^0{8}-0{4}-4000-8000-\d{12}$/.test(r.messageId ?? '')));
  });

  test('[sms-t933] a phone sender as digits; a long reference dropped', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: '+12025550100' });
    await sms.send({ to: '+12025550142', text: 'Hi', reference: 'r'.repeat(501) });
    const [request] = api.requests().slice(before);
    assert.ok(request !== undefined);
    testMatch.same(dataOf(request), {
      channel: 'SMS',
      from: '12025550100',
      to: ['12025550142'],
      text: 'Hi',
      number_formatting: false,
    });
  });

  test('[sms-t934] a message answered as blocked or rejected is a refused result with its status', async () => {
    const sms = await connected();
    api.next.push({ status: 201, body: { id: 'm-1', to: '12025550142', status: 'BLOCKED' } });
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    const refused = sent.results.find((r) => !r.isAccepted);
    assert.equal(refused?.reason, 'blocked');
    assert.equal(refused.messageId, 'm-1');
    status = 'rejected';
    // Every recipient refused: the send fails with the status as its reason.
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError, String(e));
    assert.equal(e.params['reason'], 'rejected');
  });

  test('[sms-t935] refused before the call: a template, a long text, a send time, a validity, no sender', async () => {
    const sms = await connected();
    const noFrom = SmsDexatel.named('no-from')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await noFrom.connect();
    const before = api.requests().length;
    const cases: [string, SmsDexatel, Parameters<SmsDexatel['send']>[0]][] = [
      ['template', sms, { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['text', sms, { to: '+12025550142', text: 'a'.repeat(SMS_DEXATEL_MAX_TEXT + 1) }],
      ['send-at', sms, { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 60_000) }],
      ['validity', sms, { to: '+12025550142', text: 'Hi', validityMs: 3_600_000 }],
      ['from', noFrom, { to: '+12025550142', text: 'Hi' }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    // The longest text goes.
    await sms.send({ to: '+12025550142', text: 'a'.repeat(SMS_DEXATEL_MAX_TEXT) });
  });
});

describe('errors', () => {
  test('[sms-t936] the codes of Dexatel first, then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(400, 1505), SmsAuthenticationError],
      [errorOf(400, 1625), SmsAuthenticationError],
      [errorOf(400, 1524), SmsAuthenticationError],
      [errorOf(400, 1523), SmsInvalidNumberError],
      [errorOf(400, 1506), SmsInvalidNumberError],
      [errorOf(400, 1530), SmsRejectedError],
      [errorOf(400, 1531), SmsRejectedError],
      [errorOf(400, 1510), SmsRejectedError],
      [errorOf(400, 1525), SmsQuotaError],
      [errorOf(400, 1588), SmsQuotaError],
      [errorOf(400, 1590), SmsQuotaError],
      [errorOf(400, 1589), SmsUnavailableError],
      [errorOf(400, 1535), SmsProviderError],
      [errorOf(400, 1999), SmsRejectedError],
      [{ status: 400, body: { code: 1523, message: 'fake' } }, SmsInvalidNumberError],
      [{ status: 401, body: '' }, SmsAuthenticationError],
      [{ status: 403, body: '' }, SmsAuthenticationError],
      [{ status: 429, body: '' }, SmsQuotaError],
      [{ status: 500, body: '' }, SmsProviderError],
      [{ status: 503, body: '' }, SmsUnavailableError],
      [{ status: 504, body: '' }, SmsTimeoutError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
  });

  test('[sms-t937] the code of a failed answer is the reason; an answer without an id is a provider error; a wrapped answer is read', async () => {
    const sms = await connected();
    api.next.push(errorOf(400, 1588));
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsQuotaError);
    assert.equal(e.params['reason'], '1588');
    api.next.push({ status: 201, body: { status: 'enroute' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
    api.next.push({ status: 201, body: { data: [{ id: 'm-9', status: 'enroute' }] } });
    const sent = await sms.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(sent.results[0]?.messageId, 'm-9');
  });

  test('[sms-t938] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t939] no API key stops the connect', async () => {
    attachFetch();
    const noKey = SmsDexatel.named('no-key')
      .configure({ apiKey: ' ', baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noKey.connect()),
      'leyyo.sms.dexatel.missing-api-key',
    );
  });
});

describe('ping', () => {
  test('[sms-t940] ping lists one sender with the key; a refused key fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/v1/senders');
    assert.equal(request.query.get('page_size'), '1');
    assert.equal(request.headers['x-dexatel-key'], KEYS.apiKey);
    api.next.push({ status: 401, body: '' });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t941] the config and the constants', () => {
    assert.equal(SMS_DEXATEL_CONFIG, 'leyyo.sms.dexatel.SmsDexatelConfig');
    assert.equal(SMS_DEXATEL_BASE_URL, 'https://api.dexatel.com');
    assert.equal(SMS_DEXATEL_MAX_TEXT, 1000);
    assert.equal(typeof SmsDexatelConfig, 'function');
  });
});
