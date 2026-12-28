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
  type SmsMessage,
} from '@leyyo/sms';
import {
  SMS_SENDSMS_BASE_URL,
  SMS_SENDSMS_CONFIG,
  SMS_SENDSMS_MAX_TEXT,
  SmsSendsms,
  SmsSendsmsConfig,
  type SmsSendsmsOptions,
} from '@leyyo/sms-sendsms';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, messageOf, sentOf } from './sendsms-api.ts';

/** The numbers the fake answers otherwise, whatever the order the calls come in. */
const byNumber = new Map<unknown, TestHttpReply>();
/** Fields over the usual answer of a message. */
let extra: object = {};

const api = useFakeApi((request) =>
  request.path === '/v1'
    ? sentOf(request)
    : (byNumber.get(bodyOf(request)['recipient']) ?? messageOf(request, extra)),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
  extra = {};
});

// Obviously made-up Romanian numbers: 0700 000 00x.
const ANA = '+40700000001';
const DAN = '+40700000002';
const ION = '+40700000003';

/** A SendSMS connection to the fake, open. */
async function connected(options: Partial<SmsSendsmsOptions> = {}): Promise<SmsSendsms> {
  attachFetch();
  const sms = SmsSendsms.configure({ ...KEYS, baseUrl: api.url(), ...options }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

describe('the request', () => {
  test('[sms-t1368] one JSON call per recipient with the key as Bearer, its own idempotency key, id and parts', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    extra = { parts: 2 };
    const text = 'Bicicleta ta te așteaptă & e gata';
    const sent = await sms.send({
      to: [ANA, DAN],
      text,
      from: 'Info.SMS',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, '/v1/messages');
      assert.equal(request.headers.authorization, `Bearer ${KEYS.apiKey}`);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
      assert.match(String(request.headers['idempotency-key']), /^[0-9a-f-]{36}$/);
    }
    assert.equal(new Set(requests.map((r) => r.headers['idempotency-key'])).size, 2);
    testMatch.same(
      requests.map(bodyOf).find((b) => b['recipient'] === ANA),
      {
        channel: 'sms',
        sender_id: 'Info.SMS',
        recipient: ANA,
        body: text,
        metadata: { reference: 'R-1001', tags: ['rental'] },
      },
    );
    testMatch.same(
      sent.results.map((r) => [r.to, r.messageId, r.segments]),
      [
        [ANA, '3f5828b2-23d7-4ce3-ad8d-040700000001', 2],
        [DAN, '3f5828b2-23d7-4ce3-ad8d-040700000002', 2],
      ],
    );
  });

  test('[sms-t1369] the sender of the connection; no metadata without a reference and tags', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: ANA, text: 'Hi' });
    const [request] = api.requests().slice(before);
    testMatch.same(bodyOf(request), {
      channel: 'sms',
      sender_id: '1898',
      recipient: ANA,
      body: 'Hi',
    });
  });

  test('[sms-t1370] refused before the call: a template, a long text, no sender or a phone number, a send time, a validity', async () => {
    const sms = await connected();
    const bare = SmsSendsms.named('bare')
      .configure({ apiKey: KEYS.apiKey, baseUrl: api.url() })
      .attach();
    await bare.connect();
    const before = api.requests().length;
    const cases: [string, SmsSendsms, SmsMessage][] = [
      ['template', sms, { to: ANA, template: { id: 'rental-ready' } }],
      ['text', sms, { to: ANA, text: 'a'.repeat(SMS_SENDSMS_MAX_TEXT + 1) }],
      ['from', bare, { to: ANA, text: 'Hi' }],
      ['from', sms, { to: ANA, text: 'Hi', from: '+40700000009' }],
      ['send-at', sms, { to: ANA, text: 'Hi', sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', sms, { to: ANA, text: 'Hi', validityMs: 3_600_000 }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ to: ANA, text: 'a'.repeat(SMS_SENDSMS_MAX_TEXT) });
    assert.equal(api.requests().length, before + 1);
  });
});

describe('the answer', () => {
  test('[sms-t1371] a recipient the API or the network refuses is a refused result; the others go', async () => {
    const sms = await connected();
    byNumber.set(DAN, errorOf('recipient_blocklisted', 422));
    byNumber.set(ION, errorOf('delivery_failed', 502));
    const sent = await sms.send({ to: [ANA, DAN, ION], text: 'Hi' });
    testMatch.same(sent.accepted, [ANA]);
    testMatch.same(sent.refused, [DAN, ION]);
    testMatch.same(
      sent.results.map((r) => r.reason),
      [undefined, 'recipient_blocklisted', 'delivery_failed'],
    );
  });

  test('[sms-t1372] by the status of the message: queued and sandbox are taken, failed is refused', async () => {
    const sms = await connected();
    for (const status of ['queued', 'sent', 'delivered', 'sandbox']) {
      extra = { status };
      assert.equal((await sms.send({ to: ANA, text: 'Hi' })).accepted.length, 1, status);
    }
    const failed: [object, string][] = [
      [{ status: 'failed', error_code: 'carrier_rejected' }, 'carrier_rejected'],
      [{ status: 'failed', error_code: null }, 'failed'],
      [{ status: 'undelivered' }, 'undelivered'],
    ];
    for (const [fields, reason] of failed) {
      extra = fields;
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      assert.ok(e instanceof SmsRejectedError, reason);
      assert.equal(e.params['reason'], reason);
      testMatch.same(outcomesOf(e)['refused'], [ANA]);
    }
  });

  test('[sms-t1373] an answer without an id or a known status is unknown, never accepted', async () => {
    const sms = await connected();
    const replies: TestHttpReply[] = [
      { status: 200, body: {} },
      { status: 200, body: { status: 'sent' } },
      { status: 200, body: { id: '1' } },
      { status: 200, body: { id: '1', status: 'lost' } },
      { status: 200, body: '<html></html>' },
    ];
    for (const reply of replies) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(reply));
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], [ANA]);
    }
  });
});

describe('errors', () => {
  test('[sms-t1374] the code of the answer first (also in a 200), then the status', async () => {
    const sms = await connected();
    const codes: [string, number, SmsErrorClass][] = [
      ['invalid_key', 401, SmsAuthenticationError],
      ['missing_scope', 403, SmsAuthenticationError],
      ['key_unusable', 403, SmsAuthenticationError],
      ['policy_denied', 403, SmsAuthenticationError],
      ['account_suspended', 403, SmsAuthenticationError],
      ['channel_not_active', 409, SmsAuthenticationError],
      ['invalid_phone_number', 400, SmsInvalidNumberError],
      ['validation_error', 400, SmsRejectedError],
      ['message_too_long', 400, SmsRejectedError],
      ['sender_not_allowed', 403, SmsRejectedError],
      ['recipient_blocklisted', 422, SmsRejectedError],
      ['price_not_configured', 422, SmsRejectedError],
      ['delivery_failed', 502, SmsRejectedError],
      ['invalid_idempotency_key', 400, SmsRejectedError],
      ['idempotency_conflict', 409, SmsRejectedError],
      ['out_of_credit', 402, SmsQuotaError],
      ['insufficient_funds', 402, SmsQuotaError],
      ['budget_exceeded', 402, SmsQuotaError],
      ['budget_exceeded', 422, SmsQuotaError],
      ['rate_limit_exceeded', 429, SmsQuotaError],
      ['rate_limited_key', 429, SmsQuotaError],
      ['too_many_attempts', 429, SmsQuotaError],
      ['idempotency_unavailable', 503, SmsUnavailableError],
      ['idempotency_in_progress', 409, SmsProviderError],
      ['internal_error', 500, SmsProviderError],
    ];
    const cases: [TestHttpReply, SmsErrorClass, string | undefined][] = [
      ...codes.flatMap(([code, status, cls]): [TestHttpReply, SmsErrorClass, string][] => [
        [errorOf(code, status), cls, code],
        [errorOf(code, 200), cls, code],
      ]),
      // Unknown to the docs: by the status, and never a success in a 200.
      [errorOf('new_code', 200, { id: '1', status: 'sent' }), SmsProviderError, 'new_code'],
      [errorOf('new_code', 402), SmsQuotaError, 'new_code'],
      [errorOf('new_code', 422), SmsRejectedError, 'new_code'],
      // A text is no code: it stays out of the reason.
      [errorOf('No SMS to 40700000001', 400), SmsRejectedError, undefined],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError, undefined],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1375] a timeout, a 5xx and a request still running leave the recipient unknown, and nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const answers: FakeAnswer[] = [
      'hang',
      errorOf('internal_error', 500),
      { status: 502, body: 'Bad Gateway' },
      errorOf('idempotency_in_progress', 409),
    ];
    for (const answer of answers) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      testMatch.same(outcomesOf(e)['unknown'], [ANA], JSON.stringify(answer));
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1376] a policy or a balance stops the send: the rest is unsent, not tried', async () => {
    const sms = await connected();
    const many = Array.from({ length: 12 }, (_, i) => `+4070000010${String(i).padStart(2, '0')}`);
    for (const [code, status] of [
      ['policy_denied', 403],
      ['out_of_credit', 402],
    ] as const) {
      for (const number of many) {
        byNumber.set(number, errorOf(code, status));
      }
      const before = api.requests().length;
      const e = await testTool.rejectionOf(sms.send({ to: many, text: 'Hi' }));
      testMatch.same(outcomesOf(e)['unsent'], many);
      assert.ok(api.requests().length - before <= 4, code);
    }
  });

  test('[sms-t1377] the API key is in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const off = SmsSendsms.named('off')
      .configure({ ...KEYS, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await off.connect();
    const failures: [SmsSendsms, FakeAnswer | undefined][] = [
      [sms, errorOf('invalid_key', 401)],
      [sms, { status: 500 }],
      [sms, 'hang'],
      [off, undefined],
    ];
    for (const [connection, answer] of failures) {
      for (const run of [() => connection.send({ to: ANA, text: 'Hi' }), () => connection.ping()]) {
        if (answer !== undefined) {
          api.next.push(answer);
        }
        const e = await testTool.rejectionOf(run);
        const text = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
        assert.equal(text.includes(KEYS.apiKey), false, String(e));
      }
    }
  });
});

describe('ping', () => {
  test('[sms-t1378] reads the description of the key; a refused key fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.url, '/v1');
    api.next.push(errorOf('invalid_key', 401));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t1379] no API key stops the connect', async () => {
    const none = SmsSendsms.named('no-key').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.sendsms.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t1380] the config, the address and the limit', () => {
    assert.equal(SMS_SENDSMS_CONFIG, 'leyyo.sms.sendsms.SmsSendsmsConfig');
    assert.equal(typeof SmsSendsmsConfig, 'function');
    assert.equal(SMS_SENDSMS_BASE_URL, 'https://app.sendsms.ro');
    assert.equal(SMS_SENDSMS_MAX_TEXT, 8000);
  });
});
