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
  SMS_SMSMESSENGER_BASE_URL,
  SMS_SMSMESSENGER_CONFIG,
  SmsSmsmessenger,
  SmsSmsmessengerConfig,
  type SmsSmsmessengerOptions,
} from '@leyyo/sms-smsmessenger';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, messageOf, sentOf } from './smsmessenger-api.ts';

/** The numbers the fake answers otherwise, whatever the order the calls come in. */
const byNumber = new Map<unknown, TestHttpReply>();

const api = useFakeApi((request) =>
  request.method === 'GET'
    ? sentOf(request)
    : (byNumber.get(bodyOf(request)['recipientNumber']) ?? messageOf(request)),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
});

// Obviously made-up South African numbers: 070 000 000x.
const THANDI = '+27700000001';
const PIETER = '+27700000002';
const LERATO = '+27700000003';

/** An SMSMessenger connection to the fake, open. */
async function connected(options: Partial<SmsSmsmessengerOptions> = {}): Promise<SmsSmsmessenger> {
  attachFetch();
  const sms = SmsSmsmessenger.configure({
    ...KEYS,
    baseUrl: `${api.url()}/app/api/rest/v1`,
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
  test('[sms-t1544] one JSON call per recipient, the e-mail address and the token in headers, each with an id of its own', async () => {
    const before = api.requests().length;
    const sms = await connected({ campaign: 'Rentals' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const text = 'Your bike waits at the branch & café ✓';
    const sent = await sms.send({
      to: [THANDI, PIETER],
      text,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      // The credentials are never in the address.
      assert.equal(request.url, '/app/api/rest/v1/sms/send');
      assert.equal(request.headers['email'], KEYS.email);
      assert.equal(request.headers['token'], KEYS.apiToken);
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers.accept, 'application/json');
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
      assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    }
    testMatch.same(
      requests.map(bodyOf).find((b) => b['recipientNumber'] === THANDI),
      {
        recipientNumber: THANDI,
        message: text,
        campaign: 'Rentals',
        dataField: 'R-1001',
      },
    );
    testMatch.same(
      sent.results.map((r) => [r.to, r.messageId]),
      [
        [THANDI, '4600001'],
        [PIETER, '4600002'],
      ],
    );
  });

  test('[sms-t1545] only the number and the text without a campaign and a reference; the base counts the parts', async () => {
    const sms = await connected({ campaign: ' ' });
    const before = api.requests().length;
    const text = 'a'.repeat(161);
    const sent = await sms.send({ to: THANDI, text });
    const [request] = api.requests().slice(before);
    testMatch.same(bodyOf(request), { recipientNumber: THANDI, message: text });
    assert.equal(sent.results[0]?.segments, 2);
  });

  test('[sms-t1546] refused before the call: a template, a sender, a send time, a validity', async () => {
    const sms = await connected();
    const named = SmsSmsmessenger.named('sender')
      .configure({ ...KEYS, from: 'Velo', baseUrl: api.url() })
      .attach();
    await named.connect();
    const before = api.requests().length;
    const cases: [string, SmsSmsmessenger, SmsMessage][] = [
      ['template', sms, { to: THANDI, template: { id: 'rental-ready' } }],
      ['from', sms, { to: THANDI, text: 'Hi', from: 'Velo' }],
      ['from', named, { to: THANDI, text: 'Hi' }],
      ['send-at', sms, { to: THANDI, text: 'Hi', sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', sms, { to: THANDI, text: 'Hi', validityMs: 3_600_000 }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('the answer', () => {
  test('[sms-t1547] a recipient the API refuses is a refused result with its code; the others go', async () => {
    const sms = await connected();
    byNumber.set(PIETER, errorOf(400, 2, 'Invalid mobile number'));
    byNumber.set(LERATO, {
      status: 200,
      body: { messageId: null, error: 'Invalid mobile number' },
    });
    const sent = await sms.send({ to: [THANDI, PIETER, LERATO], text: 'Hi' });
    testMatch.same(sent.accepted, [THANDI]);
    testMatch.same(sent.refused, [PIETER, LERATO]);
    testMatch.same(
      sent.results.map((r) => r.reason),
      [undefined, 'smsmessenger-2', 'smsmessenger-2'],
    );
  });

  test('[sms-t1548] an id as a number is taken, also with a 201 and without an error field', async () => {
    const sms = await connected();
    api.next.push({ status: 201, body: { messageId: 4635029 } });
    const sent = await sms.send({ to: THANDI, text: 'Hi' });
    assert.equal(sent.messageId, '4635029');
    api.next.push({ status: 200, body: { messageId: '4635030', error: '' } });
    assert.equal((await sms.send({ to: THANDI, text: 'Hi' })).messageId, '4635030');
  });

  test('[sms-t1549] an answer without an id or with an unknown error is unknown, never accepted, its text no reason', async () => {
    const sms = await connected();
    const replies: TestHttpReply[] = [
      { status: 200, body: {} },
      { status: 200, body: { messageId: null, error: null } },
      { status: 200, body: { messageId: '', error: null } },
      { status: 200, body: { messageId: null, error: 'Not sent to 27700000001' } },
      { status: 200, body: { messageId: '4635029', error: 'Not sent to 27700000001' } },
      { status: 200, body: '<html></html>' },
    ];
    for (const reply of replies) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: THANDI, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(reply));
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], [THANDI]);
    }
  });
});

describe('errors', () => {
  test('[sms-t1550] the code of the answer first (also in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass, string | undefined][] = [
      [errorOf(400, 2, 'Invalid mobile number'), SmsInvalidNumberError, 'smsmessenger-2'],
      [errorOf(200, 2, 'Invalid mobile number'), SmsInvalidNumberError, 'smsmessenger-2'],
      [errorOf(400, 3, 'Message cannot be empty'), SmsRejectedError, 'smsmessenger-3'],
      [
        { status: 400, body: { message: 'Message cannot be empty' } },
        SmsRejectedError,
        'smsmessenger-3',
      ],
      // Unknown to the docs: by the status, and never a success in a 200.
      [errorOf(400, 99, 'Something'), SmsRejectedError, 'smsmessenger-99'],
      [errorOf(200, 99, 'Something'), SmsProviderError, 'smsmessenger-99'],
      [errorOf(500, 99, 'Something'), SmsProviderError, 'smsmessenger-99'],
      // A text is no code: it stays out of the reason.
      [{ status: 400, body: { message: 'No SMS to 27700000001' } }, SmsRejectedError, undefined],
      [{ status: 401, body: 'Unauthorized' }, SmsAuthenticationError, undefined],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError, undefined],
      [{ status: 404, body: 'Not Found' }, SmsRejectedError, undefined],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError, undefined],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError, undefined],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: THANDI, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1551] a timeout and a 5xx leave the recipient unknown, and nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const answers: FakeAnswer[] = [
      'hang',
      { status: 500, body: 'Internal Server Error' },
      { status: 502, body: 'Bad Gateway' },
      { status: 503, body: 'Service Unavailable' },
    ];
    for (const answer of answers) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: THANDI, text: 'Hi' }));
      testMatch.same(outcomesOf(e)['unknown'], [THANDI], JSON.stringify(answer));
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1552] a refused token stops the send: the rest is unsent, not tried', async () => {
    const sms = await connected();
    const many = Array.from({ length: 12 }, (_, i) => `+277000001${String(i).padStart(2, '0')}`);
    for (const number of many) {
      byNumber.set(number, { status: 401, body: 'Unauthorized' });
    }
    const before = api.requests().length;
    const e = await testTool.rejectionOf(sms.send({ to: many, text: 'Hi' }));
    testMatch.same(outcomesOf(e)['unsent'], many);
    assert.ok(api.requests().length - before <= 4);
  });

  test('[sms-t1553] the token is in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const off = SmsSmsmessenger.named('off')
      .configure({ ...KEYS, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await off.connect();
    const failures: [SmsSmsmessenger, FakeAnswer | undefined][] = [
      [sms, { status: 401, body: 'Unauthorized' }],
      [sms, { status: 500 }],
      [sms, 'hang'],
      [off, undefined],
    ];
    for (const [connection, answer] of failures) {
      for (const run of [
        () => connection.send({ to: THANDI, text: 'Hi' }),
        () => connection.ping(),
      ]) {
        if (answer !== undefined) {
          api.next.push(answer);
        }
        const e = await testTool.rejectionOf(run);
        const text = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
        assert.equal(text.includes(KEYS.apiToken), false, String(e));
      }
    }
  });

  test('[sms-t1554] a server nothing listens on fails the send as unavailable, the recipient unsent', async () => {
    // A port that was free a moment ago: refused, unlike the ports fetch itself blocks.
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');
    const sms = await connected({ baseUrl: `http://127.0.0.1:${String(port)}` });
    const e = await testTool.rejectionOf(sms.send({ to: THANDI, text: 'Hi' }));
    assert.ok(e instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(e)['unsent'], [THANDI]);
  });
});

describe('ping', () => {
  test('[sms-t1555] reads the balance, zero included; a refused token fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.url, '/app/api/rest/v1/account/balance');
    assert.equal(request.headers['email'], KEYS.email);
    assert.equal(request.headers['token'], KEYS.apiToken);
    api.next.push({ status: 200, body: { creditBalance: 0 } });
    await sms.ping();
    api.next.push({ status: 401, body: 'Unauthorized' });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t1556] no e-mail address or no token stops the connect', async () => {
    for (const [name, keys] of [
      ['no-email', { email: '', apiToken: 'k' }],
      ['no-token', { email: KEYS.email, apiToken: ' ' }],
    ] as const) {
      const sms = SmsSmsmessenger.named(name).configure(keys).attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.smsmessenger.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1557] the config and the address', () => {
    assert.equal(SMS_SMSMESSENGER_CONFIG, 'leyyo.sms.smsmessenger.SmsSmsmessengerConfig');
    assert.equal(typeof SmsSmsmessengerConfig, 'function');
    assert.equal(SMS_SMSMESSENGER_BASE_URL, 'https://sms1.smsmessenger.co.za/app/api/rest/v1');
  });
});
