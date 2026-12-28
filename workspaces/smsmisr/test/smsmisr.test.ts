import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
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
  SMS_SMSMISR_BASE_URL,
  SMS_SMSMISR_CONFIG,
  SMS_SMSMISR_MAX_SEGMENTS,
  SMS_SMSMISR_SANDBOX_BASE_URL,
  SmsSmsmisr,
  SmsSmsmisrConfig,
  type SmsSmsmisrOptions,
} from '@leyyo/sms-smsmisr';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, messageOf, numberOf, sentOf } from './smsmisr-api.ts';

/** The numbers the fake answers otherwise, whatever the order the calls come in. */
const byNumber = new Map<string, TestHttpReply>();
/** Fields over the usual `data` of a message. */
let extra: object = {};

const api = useFakeApi((request) =>
  request.method === 'GET'
    ? sentOf(request)
    : (byNumber.get(numberOf(request)) ?? messageOf(request, extra)),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
  extra = {};
});

// Obviously made-up Egyptian numbers: 010 0000 000x.
const NOUR = '+201000000001';
const OMAR = '+201000000002';
const SALMA = '+201000000003';

/** An SMS Misr connection to the fake, open. */
async function connected(options: Partial<SmsSmsmisrOptions> = {}): Promise<SmsSmsmisr> {
  attachFetch();
  const sms = SmsSmsmisr.configure({
    ...KEYS,
    baseUrl: `${api.url()}/api/v2`,
    ...options,
  }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

describe('the request', () => {
  test('[sms-t1522] one JSON call per recipient, the account ID and the key in headers, an idempotency key, id and parts of its own', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    extra = { parts: 2 };
    const text = 'دراجتك جاهزة للاستلام & شكرًا';
    const sent = await sms.send({
      to: [NOUR, OMAR],
      text,
      from: '9ACME &^%7',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, '/api/v2/messages');
      assert.equal(request.headers.authorization, `Bearer ${KEYS.apiKey}`);
      assert.equal(request.headers['x-client-id'], KEYS.clientId);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
      assert.ok(String(request.headers['content-type']).startsWith('application/json'));
      assert.match(String(request.headers['idempotency-key']), /^[0-9a-f-]{36}$/);
    }
    assert.equal(new Set(requests.map((r) => r.headers['idempotency-key'])).size, 2);
    // The reference and the tags are dropped.
    testMatch.same(
      requests.map(bodyOf).find((b) => b['destination'] === NOUR),
      {
        sender: '9ACME &^%7',
        destination: NOUR,
        body: text,
      },
    );
    testMatch.same(
      sent.results.map((r) => [r.to, r.messageId, r.segments]),
      [
        [NOUR, '037b6681-f1fc-4c6e-96a3-201000000001', 2],
        [OMAR, '037b6681-f1fc-4c6e-96a3-201000000002', 2],
      ],
    );
  });

  test('[sms-t1523] a template goes to the OTP call with its code; the sender of the connection', async () => {
    const sms = await connected();
    const own = `tpl-${'0a'.repeat(16)}`;
    for (const id of ['sys-ar', own]) {
      const before = api.requests().length;
      const sent = await sms.send({ to: NOUR, template: { id, data: { code: '0K839378' } } });
      const [request] = api.requests().slice(before);
      assert.equal(request?.url, '/api/v2/otp');
      assert.match(String(request.headers['idempotency-key']), /^[0-9a-f-]{36}$/);
      testMatch.same(bodyOf(request), {
        sender: 'Velo',
        to: NOUR,
        templateCode: id,
        code: '0K839378',
      });
      assert.equal(sent.accepted.length, 1);
    }
  });

  test('[sms-t1524] a template that is not one of SMS Misr, or without exactly a code, is refused before the call', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const templates: SmsMessage['template'][] = [
      { id: 'rental-ready', data: { code: '4821' } },
      { id: 'sys-en' },
      { id: 'sys-en', data: { code: '' } },
      { id: 'sys-en', data: { code: '482 1' } },
      { id: 'sys-en', data: { code: '123456789' } },
      { id: 'sys-en', data: { code: '٤٨٢١' } },
      { id: 'sys-en', data: { code: '4821', name: 'Nour' } },
    ];
    for (const template of templates) {
      const e = await testTool.rejectionOf(
        sms.send({ to: NOUR, ...(template === undefined ? {} : { template }) }),
      );
      assert.ok(e instanceof SmsInvalidError, JSON.stringify(template));
      assert.equal(e.params['field'], 'template');
      // The code is a secret of the recipient.
      assert.equal(inspect(e, { depth: 20 }).includes('123456789'), false);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t1525] refused before the call: no sender or one it cannot take, a send time, a validity', async () => {
    const sms = await connected();
    const bare = SmsSmsmisr.named('bare')
      .configure({ clientId: 'c', apiKey: 'k', baseUrl: api.url() })
      .attach();
    await bare.connect();
    const before = api.requests().length;
    const cases: [string, SmsSmsmisr, SmsMessage][] = [
      ['from', bare, { to: NOUR, text: 'Hi' }],
      ['from', sms, { to: NOUR, text: 'Hi', from: NOUR }],
      ['from', sms, { to: NOUR, text: 'Hi', from: 'Velo  Eg' }],
      ['send-at', sms, { to: NOUR, text: 'Hi', sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', sms, { to: NOUR, text: 'Hi', validityMs: 3_600_000 }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t1526] at most 5 parts, a line break counted as two characters; the text goes as it is', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const taken = [
      'a'.repeat(765),
      'ط'.repeat(335),
      `${'a'.repeat(763)}\n`,
      `${'a'.repeat(763)}\r\n`,
    ];
    const refused = ['a'.repeat(766), 'ط'.repeat(336), `${'a'.repeat(764)}\n`];
    for (const text of refused) {
      const e = await testTool.rejectionOf(sms.send({ to: NOUR, text }));
      assert.ok(e instanceof SmsInvalidError, String(text.length));
      assert.equal(e.params['field'], 'text');
    }
    assert.equal(api.requests().length, before);
    for (const text of taken) {
      await sms.send({ to: NOUR, text });
      assert.equal(bodyOf(api.requests().at(-1))['body'], text);
    }
  });
});

describe('the answer', () => {
  test('[sms-t1527] a recipient the API refuses is a refused result with its code; the others go', async () => {
    const sms = await connected();
    byNumber.set(OMAR, errorOf('sms_invalid_destination', 400));
    byNumber.set(SALMA, errorOf('sms_route_unavailable', 409));
    const sent = await sms.send({ to: [NOUR, OMAR, SALMA], text: 'Hi' });
    testMatch.same(sent.accepted, [NOUR]);
    testMatch.same(sent.refused, [OMAR, SALMA]);
    testMatch.same(
      sent.results.map((r) => r.reason),
      [undefined, 'sms_invalid_destination', 'sms_route_unavailable'],
    );
  });

  test('[sms-t1528] a message answered as rejected is refused', async () => {
    const sms = await connected();
    extra = { status: 'Rejected' };
    const e = await testTool.rejectionOf(sms.send({ to: NOUR, text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    assert.equal(e.params['reason'], 'rejected');
    testMatch.same(outcomesOf(e)['refused'], [NOUR]);
  });

  test('[sms-t1529] an answer without ok and an id is unknown, never accepted', async () => {
    const sms = await connected();
    const replies: TestHttpReply[] = [
      { status: 202, body: {} },
      { status: 202, body: { ok: true, data: null, error: null } },
      { status: 202, body: { ok: true, data: { status: 'Queued', parts: 1 }, error: null } },
      { status: 202, body: { ok: true, data: { id: ' ' }, error: null } },
      { status: 202, body: { ok: false, data: { id: '1', status: 'Queued' }, error: null } },
      { status: 200, body: '<html></html>' },
    ];
    for (const reply of replies) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: NOUR, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(reply));
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], [NOUR]);
    }
  });

  test('[sms-t1530] parts that are no count are left to the base', async () => {
    const sms = await connected();
    for (const parts of [0, '2', null]) {
      extra = { parts };
      const sent = await sms.send({ to: NOUR, text: 'a'.repeat(161) });
      assert.equal(sent.results[0]?.segments, 2, String(parts));
    }
  });
});

describe('errors', () => {
  test('[sms-t1531] the code of the answer first (also in a 200), then the status', async () => {
    const sms = await connected();
    const codes: [string, number, SmsErrorClass][] = [
      ['invalid_credentials', 401, SmsAuthenticationError],
      ['forbidden', 403, SmsAuthenticationError],
      ['sms_forbidden', 403, SmsAuthenticationError],
      ['sms_invalid_destination', 400, SmsInvalidNumberError],
      ['invalid_input', 400, SmsRejectedError],
      ['sms_invalid_body', 400, SmsRejectedError],
      ['otp_invalid_code', 400, SmsRejectedError],
      ['request_too_large', 413, SmsRejectedError],
      ['sms_part_limit', 422, SmsRejectedError],
      ['otp_template_unavailable', 422, SmsRejectedError],
      ['sms_route_unavailable', 409, SmsRejectedError],
      ['wallet_credit_unavailable', 409, SmsQuotaError],
      ['rate_limited', 429, SmsQuotaError],
      ['otp_rate_limited', 429, SmsQuotaError],
      ['temporarily_unavailable', 503, SmsUnavailableError],
      ['sms_key_conflict', 409, SmsProviderError],
      ['unexpected', 500, SmsProviderError],
    ];
    const cases: [TestHttpReply, SmsErrorClass, string | undefined][] = [
      ...codes.flatMap(([code, status, cls]): [TestHttpReply, SmsErrorClass, string][] => [
        [errorOf(code, status), cls, code],
        [errorOf(code, 200), cls, code],
      ]),
      // Unknown to the docs: by the status, and never a success in a 200.
      [errorOf('new_code', 200), SmsProviderError, 'new_code'],
      [errorOf('new_code', 409), SmsProviderError, 'new_code'],
      [errorOf('new_code', 422), SmsRejectedError, 'new_code'],
      // A text is no code: it stays out of the reason.
      [errorOf('No SMS to 201000000001', 400), SmsRejectedError, undefined],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError, undefined],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: NOUR, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1532] a timeout, a 5xx and a conflict leave the recipient unknown, and nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const answers: FakeAnswer[] = [
      'hang',
      errorOf('unexpected', 500),
      errorOf('temporarily_unavailable', 503),
      errorOf('sms_key_conflict', 409),
      { status: 502, body: 'Bad Gateway' },
    ];
    for (const answer of answers) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: NOUR, text: 'Hi' }));
      testMatch.same(outcomesOf(e)['unknown'], [NOUR], JSON.stringify(answer));
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1533] a sender or a balance stops the send: the rest is unsent, not tried', async () => {
    const sms = await connected();
    const many = Array.from({ length: 12 }, (_, i) => `+2010000001${String(i).padStart(2, '0')}`);
    for (const [code, status] of [
      ['sms_forbidden', 403],
      ['wallet_credit_unavailable', 409],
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

  test('[sms-t1534] the API key is in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const off = SmsSmsmisr.named('off')
      .configure({ ...KEYS, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await off.connect();
    const failures: [SmsSmsmisr, FakeAnswer | undefined][] = [
      [sms, errorOf('invalid_credentials', 401)],
      [sms, { status: 500 }],
      [sms, 'hang'],
      [off, undefined],
    ];
    for (const [connection, answer] of failures) {
      for (const run of [
        () => connection.send({ to: NOUR, text: 'Hi' }),
        () => connection.ping(),
      ]) {
        if (answer !== undefined) {
          api.next.push(answer);
        }
        const e = await testTool.rejectionOf(run);
        const text = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
        assert.equal(text.includes(KEYS.apiKey), false, String(e));
      }
    }
  });

  test('[sms-t1535] a server nothing listens on fails the send as unavailable, the recipient unsent', async () => {
    // A port that was free a moment ago: refused, unlike the ports fetch itself blocks.
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');
    const sms = await connected({ baseUrl: `http://127.0.0.1:${String(port)}` });
    const e = await testTool.rejectionOf(sms.send({ to: NOUR, text: 'Hi' }));
    assert.ok(e instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(e)['unsent'], [NOUR]);
  });
});

describe('ping', () => {
  test('[sms-t1536] reads the senders; a refused key fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.url, '/api/v2/senders');
    assert.equal(request.headers['x-client-id'], KEYS.clientId);
    assert.equal(request.headers.authorization, `Bearer ${KEYS.apiKey}`);
    api.next.push(errorOf('invalid_credentials', 401));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push(errorOf('forbidden', 200));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t1537] no account ID or no API key stops the connect', async () => {
    for (const [name, keys] of [
      ['no-client', { clientId: ' ', apiKey: 'k' }],
      ['no-key', { clientId: 'c', apiKey: '' }],
    ] as const) {
      const sms = SmsSmsmisr.named(name).configure(keys).attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.smsmisr.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1538] the config, the addresses and the limit', () => {
    assert.equal(SMS_SMSMISR_CONFIG, 'leyyo.sms.smsmisr.SmsSmsmisrConfig');
    assert.equal(typeof SmsSmsmisrConfig, 'function');
    assert.equal(SMS_SMSMISR_BASE_URL, 'https://api.smsmisr.com/api/v2');
    assert.equal(SMS_SMSMISR_SANDBOX_BASE_URL, 'https://api.smsmisr.com/sandbox/api/v2');
    assert.equal(SMS_SMSMISR_MAX_SEGMENTS, 5);
  });

  test('[sms-t1539] SMS Misr documents no delivery reports of SMS, so the driver reads none', async () => {
    const sms = await connected();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: '{}' })),
      'leyyo.sms.report.unsupported',
    );
  });
});
