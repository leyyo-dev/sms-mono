import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { inspect } from 'node:util';
import { BaseError, provider } from '@leyyo/core';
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
  type SmsRecipientOutcomes,
} from '@leyyo/sms';
import {
  SMS_CPSMS_BASE_URL,
  SMS_CPSMS_CONFIG,
  SMS_CPSMS_MAX_PARTS,
  SmsCpsms,
  SmsCpsmsConfig,
  type SmsCpsmsOptions,
} from '@leyyo/sms-cpsms';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { bodyOf, creditOf, errorOf, KEYS, sentOf } from './cpsms-api.ts';

const api = useFakeApi((request) =>
  request.path === '/v2/creditvalue' ? creditOf() : sentOf(request, 2),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** The `Authorization` header of the account of the tests. */
const BASIC = `Basic ${Buffer.from(`${KEYS.username}:${KEYS.apiKey}`).toString('base64')}`;

/** A CPSMS.dk connection to the fake, open. */
async function connected(extra: Partial<SmsCpsmsOptions> = {}): Promise<SmsCpsms> {
  attachFetch();
  const sms = SmsCpsms.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t1162] one request to every recipient with Basic; the id of the send goes into the report address', async () => {
    const before = api.requests().length;
    const sms = await connected({ callbackUrl: 'https://velo.example/sms/cpsms?secret=k' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    // Half a second over: the time is rounded up, never early.
    const soon = new Date('2027-03-01T09:30:00.500Z');
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      sendAt: soon,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v2/send');
    assert.equal(request.headers.authorization, BASIC);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    assert.match(sent.messageId, /^[0-9a-f]{32}$/);
    testMatch.same(bodyOf(request), {
      to: ['12025550142', '447700900123'],
      message: 'Your bike waits at the branch.',
      format: 'GSM',
      reference: 'R-1001',
      from: 'Velo',
      timestamp: Date.parse('2027-03-01T09:30:01Z') / 1000,
      dlr_url: `https://velo.example/sms/cpsms?secret=k&id=${sent.messageId}`,
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId === undefined));
  });

  test('[sms-t1163] only the given fields; UNICODE for a UCS-2 text; the id as the reference without a short one', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const plain = await sms.send({ to: '+12025550142', text: 'Şubede' });
    const long = await sms.send({
      to: '+12025550142',
      text: 'Hi',
      from: '+12025550100',
      reference: 'R'.repeat(33),
    });
    const [first, second] = api.requests().slice(before);
    testMatch.same(bodyOf(first), {
      to: ['12025550142'],
      message: 'Şubede',
      format: 'UNICODE',
      reference: plain.messageId,
    });
    testMatch.same(bodyOf(second), {
      to: ['12025550142'],
      message: 'Hi',
      format: 'GSM',
      reference: long.messageId,
      from: '12025550100',
    });
  });

  test('[sms-t1164] refused before the call: a template, a text CPSMS.dk would shorten, validity', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsCpsms['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['text', { to: '+12025550142', text: 'a'.repeat(1531) }],
      ['text', { to: '+12025550142', text: 'ş'.repeat(671) }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 60 * 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    for (const text of ['a'.repeat(1530), 'ş'.repeat(670)]) {
      const sent = await sms.send({ to: '+12025550142', text });
      assert.equal(sent.accepted.length, 1);
    }
  });
});

describe('the answer', () => {
  test('[sms-t1165] a 207 is read by number, not by position: sent, failed, left out, named twice', async () => {
    const sms = await connected();
    api.next.push({
      status: 207,
      body: {
        success: [
          { to: '447700900123', cost: 1, smsAmount: 1 },
          { to: 12025550142, cost: 1.6 },
          { to: '447700900123', cost: 1, smsAmount: 3 },
        ],
        error: [
          {
            code: 409,
            message: 'Phone number length and country code do not match.',
            to: '12025550143',
          },
          { code: 409, message: 'A duplicate', to: '447700900123' },
        ],
      },
    });
    const sent = await sms.send({
      to: ['+12025550142', '+12025550143', '+447700900123', '+12025550144'],
      text: 'Hi',
    });
    testMatch.same(sent.results, [
      { to: '+12025550142', isAccepted: true, segments: 1 },
      { to: '+12025550143', isAccepted: false, reason: '409' },
      { to: '+447700900123', isAccepted: true, segments: 1 },
      { to: '+12025550144', isAccepted: false, reason: 'not-answered' },
    ]);
  });

  test('[sms-t1166] nothing sent: the class the errors share, else rejected; an unclear answer is unknown', async () => {
    const sms = await connected();
    const to = ['+12025550142', '+12025550143'];
    const errors = (first: number, second?: number): FakeAnswer => ({
      status: 207,
      body: {
        success: [],
        error: [
          { code: first, message: 'x', to: '12025550142' },
          ...(second === undefined ? [] : [{ code: second, message: 'x', to: '12025550143' }]),
        ],
      },
    });
    const cases: [FakeAnswer, SmsErrorClass, keyof SmsRecipientOutcomes][] = [
      [errors(409, 409), SmsInvalidNumberError, 'unsent'],
      [errors(402, 402), SmsQuotaError, 'unsent'],
      [errors(409, 400), SmsRejectedError, 'refused'],
      [errors(409, 500), SmsProviderError, 'unknown'],
      [errors(409, 4242), SmsProviderError, 'unknown'],
      [errors(409), SmsProviderError, 'unknown'],
      [{ status: 200, body: { success: [] } }, SmsProviderError, 'unknown'],
      [{ status: 200, body: 'OK' }, SmsProviderError, 'unknown'],
    ];
    for (const [reply, cls, outcome] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      testMatch.same((e.sensitive['recipients'] as SmsRecipientOutcomes)[outcome], to);
    }
  });
});

describe('errors', () => {
  test('[sms-t1167] the codes of CPSMS.dk first (also in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(400), SmsRejectedError],
      [errorOf(401), SmsAuthenticationError],
      [errorOf(402), SmsQuotaError],
      [errorOf(403), SmsAuthenticationError],
      [errorOf(404), SmsRejectedError],
      [errorOf(406), SmsRejectedError],
      [errorOf(409), SmsInvalidNumberError],
      [errorOf(500), SmsProviderError],
      [errorOf(402, 200), SmsQuotaError],
      [errorOf(402, 400), SmsQuotaError],
      [errorOf(4242, 200), SmsProviderError],
      [{ status: 402, body: 'Payment Required' }, SmsQuotaError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
    }
    for (const status of [200, 400]) {
      api.next.push(errorOf(400, status));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof SmsRejectedError);
      assert.equal(e.params['reason'], '400');
    }
  });

  test('[sms-t1168] a timeout or a 5xx leaves the recipients unknown and is not sent again; no error shows the API key', async () => {
    const sms = await connected({ callTimeoutMs: 300 });
    const to = ['+12025550142', '+12025550143'];
    const errors: unknown[] = [];
    for (const reply of ['hang', errorOf(500), { status: 503, body: 'x' }] as const) {
      const before = api.requests().length;
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof BaseError);
      testMatch.same((e.sensitive['recipients'] as SmsRecipientOutcomes).unknown, to);
      assert.equal(api.requests().length, before + 1);
      errors.push(e);
    }
    api.next.push(errorOf(401));
    errors.push(await testTool.rejectionOf(sms.send({ to, text: 'Hi' })));
    smses.$testReset();
    const away = await connected({ baseUrl: 'http://127.0.0.1:9' });
    const refused = await testTool.rejectionOf(away.send({ to, text: 'Hi' }));
    assert.ok(refused instanceof SmsUnavailableError);
    for (const e of [...errors, refused]) {
      const shown = inspect(e, { depth: 12, showHidden: true });
      assert.ok(!shown.includes(KEYS.apiKey) && !shown.includes(BASIC));
    }
  });

  test('[sms-t1169] no username or no API key stops the connect; ping reads the points', async () => {
    attachFetch();
    for (const [name, keys] of [
      ['no-username', { username: '', apiKey: KEYS.apiKey }],
      ['no-key', { username: KEYS.username, apiKey: ' ' }],
    ] as const) {
      const sms = SmsCpsms.named(name)
        .configure({ ...keys, baseUrl: api.url() })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.cpsms.missing-credentials',
      );
    }
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/v2/creditvalue');
    assert.equal(request.headers.authorization, BASIC);
    api.next.push(errorOf(401), errorOf(403, 200), { status: 200, body: {} });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    await assert.rejects(sms.ping(), SmsProviderError);
  });
});

describe('package', () => {
  test('[sms-t1172] the config, the address and the limit', () => {
    assert.equal(SMS_CPSMS_CONFIG, 'leyyo.sms.cpsms.SmsCpsmsConfig');
    assert.equal(typeof SmsCpsmsConfig, 'function');
    assert.equal(SMS_CPSMS_BASE_URL, 'https://api.cpsms.dk');
    assert.equal(SMS_CPSMS_MAX_PARTS, 10);
  });
});
