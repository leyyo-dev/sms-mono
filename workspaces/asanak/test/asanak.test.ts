import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import { BaseError, provider } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import type { TestHttpReply } from '@leyyo/test';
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
  SMS_ASANAK_BASE_URL,
  SMS_ASANAK_CONFIG,
  SmsAsanak,
  SmsAsanakConfig,
  type SmsAsanakOptions,
} from '@leyyo/sms-asanak';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, bodyOf, dataOf, KEYS, sentOf } from './asanak-api.ts';

/** What the fake answers for a number, whatever the order the calls come in. */
const byNumber = new Map<string, TestHttpReply>();

const api = useFakeApi(
  (request) => byNumber.get(String(bodyOf(request)['destination'])) ?? sentOf(request),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
});

// Obviously made-up Iranian numbers: 0912 000 00xx, and a line 021 0000 0000.
const ALI = '+989120000001';
const SARA = '+989120000002';
const REZA = '+989120000003';
const LINE = '+982100000000';

const DAY_MS = 24 * 60 * 60 * 1000;

const BAD_CREDENTIALS = 'Username or Password is not valid.';

/** An Asanak connection to the fake, open. */
async function connected(options: Partial<SmsAsanakOptions> = {}): Promise<SmsAsanak> {
  attachFetch();
  const sms = SmsAsanak.configure({
    ...KEYS,
    from: LINE,
    baseUrl: api.url(),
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
  test('[sms-t1698] one JSON call per recipient, the credentials only in the body, an id of its own', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const text = 'دوچرخه شما آماده است & منتظر';
    const sent = await sms.send({
      to: [ALI, SARA],
      text,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, '/webservice/v2rest/sendsms');
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
      assert.equal(request.headers.accept, 'application/json');
      assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    }
    // The reference and the tags are dropped; the blacklist is left to Asanak's default.
    testMatch.same(
      requests.map(bodyOf).find((b) => b['destination'] === '09120000001'),
      { ...KEYS, source: '982100000000', message: text, destination: '09120000001' },
    );
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId]),
      [
        [ALI, true, '1230001'],
        [SARA, true, '1230002'],
      ],
    );
  });

  test('[sms-t1699] a line of the message wins over the one of the connection; a short one goes as it is', async () => {
    const sms = await connected();
    for (const [from, source] of [
      ['+98 21 0000 0001', '982100000001'],
      ['10004346', '10004346'],
    ] as const) {
      await sms.send({ to: ALI, text: 'Hi', from });
      assert.equal(bodyOf(api.requests().at(-1))['source'], source);
    }
  });

  test('[sms-t1700] a template goes to its own method with its values, without a line', async () => {
    const sms = await connected({ from: undefined });
    const data = { code: '482193', branch: 'ونک' };
    await sms.send({ to: ALI, template: { id: '101', data } });
    const request = api.requests().at(-1);
    assert.equal(request?.url, '/webservice/v2rest/template');
    testMatch.same(bodyOf(request), {
      ...KEYS,
      template_id: 101,
      parameters: data,
      destination: '09120000001',
    });
    await sms.send({ to: ALI, template: { id: '102' } });
    testMatch.same(bodyOf(api.requests().at(-1))['parameters'], {});
    const before = api.requests().length;
    for (const id of ['rental-ready', '0', '1.5']) {
      const e = await testTool.rejectionOf(sms.send({ to: ALI, template: { id, data } }));
      assert.ok(e instanceof SmsInvalidError, id);
      assert.equal(e.params['field'], 'template');
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t1701] shouldSendToBlacklist goes as 1 or 0, for a text and a template', async () => {
    for (const [shouldSendToBlacklist, expected] of [
      [true, 1],
      [false, 0],
    ] as const) {
      const sms = await connected({ shouldSendToBlacklist });
      await sms.send({ to: ALI, text: 'Hi' });
      assert.equal(bodyOf(api.requests().at(-1))['send_to_blacklist'], expected);
      await sms.send({ to: ALI, template: { id: '101', data: { code: '1' } } });
      assert.equal(bodyOf(api.requests().at(-1))['send_to_blacklist'], expected);
      smses.$testReset();
    }
  });

  test('[sms-t1702] refused before the call: no line or a name, a number that is no Iranian mobile, a send time, a validity', async () => {
    const sms = await connected();
    const bare = SmsAsanak.named('bare')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await bare.connect();
    const before = api.requests().length;
    const template = { id: '101', data: { code: '1' } };
    const sendAt = new Date(Date.now() + DAY_MS);
    const cases: [string, SmsAsanak, SmsMessage][] = [
      ['from', bare, { to: ALI, text: 'Hi' }],
      ['from', sms, { to: ALI, text: 'Hi', from: 'Velo' }],
      ['to', sms, { to: [ALI, '+447700900123'], text: 'Hi' }],
      ['to', sms, { to: LINE, text: 'Hi' }],
      ['to', sms, { to: '+447700900123', template }],
      ['send-at', sms, { to: ALI, text: 'Hi', sendAt }],
      ['send-at', sms, { to: ALI, template, sendAt }],
      ['validity', sms, { to: ALI, text: 'Hi', validityMs: 3_600_000 }],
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
  test('[sms-t1703] a recipient Asanak refuses is a refused result with its code; the others go', async () => {
    const sms = await connected();
    byNumber.set('09120000002', answerOf(1010, 406, 'Destination list is not valid.'));
    byNumber.set('09120000003', answerOf(1001, 406, 'Destination is in your blacklist.'));
    const sent = await sms.send({ to: [ALI, SARA, REZA], text: 'Hi' });
    testMatch.same(sent.accepted, [ALI]);
    testMatch.same(sent.refused, [SARA, REZA]);
    testMatch.same(
      sent.results.map((r) => r.reason),
      [undefined, '1010', '1001'],
    );
  });

  test('[sms-t1704] an id may come as a text', async () => {
    const sms = await connected();
    api.next.push(dataOf(['12345678901234567890']));
    assert.equal((await sms.send({ to: ALI, text: 'Hi' })).messageId, '12345678901234567890');
  });

  test('[sms-t1705] an answer without an id is unknown, never accepted', async () => {
    const sms = await connected();
    const replies: TestHttpReply[] = [
      dataOf([]),
      dataOf([0]),
      dataOf([null]),
      dataOf(['x']),
      dataOf(null),
      dataOf({ credit: 1 }),
      { status: 200, body: { data: [123456] } },
      { status: 200, body: {} },
      { status: 200, body: '<html></html>' },
    ];
    for (const reply of replies) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ALI, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(reply));
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], [ALI]);
    }
  });
});

describe('errors', () => {
  /** The class and the reason of the error every answer gives, beside the expected ones. */
  async function errorsOf(
    cases: readonly (readonly [TestHttpReply, SmsErrorClass, string | undefined])[],
  ): Promise<{ readonly actual: unknown[]; readonly expected: unknown[] }> {
    const sms = await connected();
    const actual: unknown[] = [];
    for (const [reply] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ALI, text: 'Hi' }));
      assert.ok(e instanceof BaseError, String(e));
      actual.push([reply, e.constructor.name, e.params['reason']]);
    }
    return { actual, expected: cases.map(([reply, cls, reason]) => [reply, cls.name, reason]) };
  }

  test('[sms-t1706] the code of the answer first, also in a 200', async () => {
    const codes: [number, number, SmsErrorClass][] = [
      [429, 429, SmsQuotaError],
      [1001, 403, SmsRejectedError],
      [1002, 406, SmsAuthenticationError],
      [1004, 500, SmsProviderError],
      [1005, 402, SmsQuotaError],
      [1006, 402, SmsQuotaError],
      [1008, 400, SmsRejectedError],
      [1009, 412, SmsQuotaError],
      [1010, 406, SmsInvalidNumberError],
      [1012, 401, SmsAuthenticationError],
      [1013, 403, SmsRejectedError],
      [1014, 400, SmsRejectedError],
      [1015, 401, SmsAuthenticationError],
      [1015, 403, SmsAuthenticationError],
      // Asanak's own examples send these with a 400.
      [429, 400, SmsQuotaError],
      [500, 400, SmsProviderError],
    ];
    const { actual, expected } = await errorsOf(
      codes.flatMap(([code, status, cls]) => [
        [answerOf(code, status), cls, String(code)] as const,
        [answerOf(String(code), 200), cls, String(code)] as const,
      ]),
    );
    assert.deepEqual(actual, expected);
  });

  test('[sms-t1707] 1008 is wrong credentials by its status or its message, else a wrong parameter', async () => {
    const { actual, expected } = await errorsOf([
      [answerOf(1008, 401), SmsAuthenticationError, '1008'],
      [answerOf(1008, 400, BAD_CREDENTIALS), SmsAuthenticationError, '1008'],
      [answerOf(1008, 200, BAD_CREDENTIALS), SmsAuthenticationError, '1008'],
      [answerOf(1008, 400, 'Source is empty'), SmsRejectedError, '1008'],
      [answerOf(1008, 200, 'parameters must be array.'), SmsRejectedError, '1008'],
    ]);
    assert.deepEqual(actual, expected);
  });

  test('[sms-t1708] without a known code the status says it; an unknown code in a 200 is no success', async () => {
    const { actual, expected } = await errorsOf([
      [answerOf(1999, 200), SmsProviderError, '1999'],
      [answerOf(1999, 400), SmsRejectedError, '1999'],
      [answerOf(1999, 500), SmsProviderError, '1999'],
      // The success code under an error status is no success.
      [answerOf(200, 500, 'success', [1]), SmsProviderError, undefined],
      [{ status: 401 }, SmsAuthenticationError, undefined],
      [{ status: 402 }, SmsQuotaError, undefined],
      [{ status: 412 }, SmsQuotaError, undefined],
      [{ status: 429 }, SmsQuotaError, undefined],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError, undefined],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError, undefined],
    ]);
    assert.deepEqual(actual, expected);
  });

  test('[sms-t1709] a timeout and a 5xx leave the recipient unknown, and nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const answers: FakeAnswer[] = [
      'hang',
      answerOf(1004, 500),
      answerOf(500, 400),
      { status: 502, body: 'Bad Gateway' },
      { status: 503 },
    ];
    for (const answer of answers) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ALI, text: 'Hi' }));
      testMatch.same(outcomesOf(e)['unknown'], [ALI], JSON.stringify(answer));
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1710] no credit, a wrong password or a line that is not active stops the send: the rest is unsent', async () => {
    const sms = await connected();
    const many = Array.from({ length: 12 }, (_, i) => `+9891200001${String(i).padStart(2, '0')}`);
    for (const reply of [
      answerOf(1006, 402),
      answerOf(1008, 401, BAD_CREDENTIALS),
      answerOf(1002, 406),
    ]) {
      for (const number of many) {
        byNumber.set(`0${number.slice(3)}`, reply);
      }
      const before = api.requests().length;
      const e = await testTool.rejectionOf(sms.send({ to: many, text: 'Hi' }));
      testMatch.same(outcomesOf(e)['unsent'], many);
      assert.ok(api.requests().length - before <= 4);
    }
  });

  test('[sms-t1711] a send that stops halfway says who got the message, who may have and who did not', async () => {
    const sms = await connected();
    const many = Array.from({ length: 40 }, (_, i) => `+9891200001${String(i).padStart(2, '0')}`);
    byNumber.set('09120000102', answerOf(1004, 500));
    const e = await testTool.rejectionOf(sms.send({ to: many, text: 'Hi' }));
    assert.ok(e instanceof SmsProviderError);
    const { accepted = [], refused, unknown, unsent = [] } = outcomesOf(e);
    testMatch.same(unknown, ['+989120000102']);
    testMatch.same(refused, []);
    assert.ok(accepted.includes('+989120000100'));
    assert.ok(unsent.includes('+989120000139'));
    assert.equal(accepted.length + unsent.length, 39);
  });

  test('[sms-t1712] a server nothing listens on fails the send as unavailable, the recipient unsent', async () => {
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');
    const sms = await connected({ baseUrl: `http://127.0.0.1:${String(port)}` });
    const e = await testTool.rejectionOf(sms.send({ to: ALI, text: 'Hi' }));
    assert.ok(e instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(e)['unsent'], [ALI]);
  });

  test('[sms-t1713] the password of the body is in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const answers: FakeAnswer[] = [
      answerOf(1008, 401, BAD_CREDENTIALS),
      answerOf(1012, 200),
      { status: 500 },
      'hang',
    ];
    for (const answer of answers) {
      for (const run of [() => sms.send({ to: ALI, text: 'Hi' }), () => sms.ping()]) {
        api.next.push(answer);
        const e = await testTool.rejectionOf(run);
        const text = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
        assert.equal(text.includes(KEYS.password), false, String(e));
      }
    }
  });
});

describe('ping', () => {
  test('[sms-t1716] reads the credit; refused credentials fail it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/webservice/v2rest/getcredit');
    testMatch.same(bodyOf(request), KEYS);
    api.next.push(answerOf('1012', 401), answerOf(1008, 200, BAD_CREDENTIALS));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t1717] no username or no password stops the connect', async () => {
    for (const [name, keys] of [
      ['no-username', { username: ' ', password: 'p' }],
      ['no-password', { username: 'u', password: '' }],
    ] as const) {
      const sms = SmsAsanak.named(name).configure(keys).attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.asanak.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1718] the config and the address', () => {
    assert.equal(SMS_ASANAK_CONFIG, 'leyyo.sms.asanak.SmsAsanakConfig');
    assert.equal(typeof SmsAsanakConfig, 'function');
    assert.equal(SMS_ASANAK_BASE_URL, 'https://sms.asanak.ir');
  });

  test('[sms-t1719] Asanak pushes no delivery reports, so the driver reads none', async () => {
    const sms = await connected();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: '{}' })),
      'leyyo.sms.report.unsupported',
    );
  });
});
