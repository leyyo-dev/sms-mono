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
  type SmsTemplate,
} from '@leyyo/sms';
import {
  SMS_SMSIR_BASE_URL,
  SMS_SMSIR_CONFIG,
  SMS_SMSIR_MAX_RECIPIENTS,
  SmsSmsir,
  SmsSmsirConfig,
  type SmsSmsirOptions,
} from '@leyyo/sms-smsir';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, bodyOf, idsOf, KEYS, PACK_ID, sentOf } from './smsir-api.ts';

/** What the fake answers for a number of a template, whatever the order the calls come in. */
const byNumber = new Map<string, TestHttpReply>();

const api = useFakeApi(
  (request) => byNumber.get(String(bodyOf(request)['mobile'])) ?? sentOf(request),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
});

// Obviously made-up Iranian numbers: 0912 000 00xx.
const ALI = '+989120000001';
const SARA = '+989120000002';
const REZA = '+989120000003';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** An SMS.ir connection to the fake, open. */
async function connected(options: Partial<SmsSmsirOptions> = {}): Promise<SmsSmsir> {
  attachFetch();
  const sms = SmsSmsir.configure({ ...KEYS, baseUrl: `${api.url()}/v1`, ...options }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

/** The field a message is refused for, before any call. */
async function refusalOf(sms: SmsSmsir, message: SmsMessage): Promise<unknown> {
  const before = api.requests().length;
  const e = await testTool.rejectionOf(sms.send(message));
  assert.ok(e instanceof SmsInvalidError, String(e));
  assert.equal(api.requests().length, before);
  return e.params['field'];
}

describe('the request', () => {
  test('[sms-t1676] one JSON call to every recipient, the key in its header, the ids in the order sent', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const text = 'دوچرخه شما آماده است & منتظر';
    const sent = await sms.send({
      to: [SARA, ALI],
      text,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const [request, ...rest] = api.requests().slice(before);
    assert.equal(rest.length, 0);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/v1/send/bulk');
    assert.equal(request.headers['x-api-key'], KEYS.apiKey);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.equal(request.headers.accept, 'application/json');
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    // The reference and the tags are dropped.
    testMatch.same(bodyOf(request), {
      lineNumber: 30004505000017,
      messageText: text,
      mobiles: ['9120000002', '9120000001'],
    });
    assert.equal(sent.messageId, PACK_ID);
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId]),
      [
        [SARA, true, '86520002'],
        [ALI, true, '86520001'],
      ],
    );
  });

  test('[sms-t1677] a send time goes in Unix seconds, rounded up', async () => {
    const sms = await connected();
    const seconds = Math.floor(Date.now() / 1000) + 86_400;
    for (const [ms, expected] of [
      [0, seconds],
      [1, seconds + 1],
      [999, seconds + 1],
    ] as const) {
      await sms.send({ to: ALI, text: 'Hi', sendAt: new Date(seconds * 1000 + ms) });
      assert.equal(bodyOf(api.requests().at(-1))['sendDateTime'], expected);
    }
  });

  test('[sms-t1678] a send time less than an hour or more than 365 days ahead is refused before the call', async () => {
    const sms = await connected();
    for (const ahead of [HOUR_MS - 60_000, 365 * DAY_MS + 60_000]) {
      const sendAt = new Date(Date.now() + ahead);
      assert.equal(await refusalOf(sms, { to: ALI, text: 'Hi', sendAt }), 'send-at');
    }
    for (const ahead of [HOUR_MS + 60_000, 365 * DAY_MS - 60_000]) {
      const sendAt = new Date(Date.now() + ahead);
      const sent = await sms.send({ to: ALI, text: 'Hi', sendAt });
      assert.equal(sent.accepted.length, 1);
    }
  });

  test('[sms-t1679] a template goes to send/verify, one number per call, also without a line', async () => {
    const sms = await connected({ lineNumber: undefined });
    const before = api.requests().length;
    const data = { CODE: '482193', BRANCH: 'ا'.repeat(25) };
    const sent = await sms.send({ to: [ALI, SARA], template: { id: '123456', data } });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    assert.ok(requests.every((r) => r.url === '/v1/send/verify' && r.method === 'POST'));
    testMatch.same(
      requests.map(bodyOf).find((b) => b['mobile'] === '9120000001'),
      {
        mobile: '9120000001',
        templateId: 123456,
        parameters: [
          { name: 'CODE', value: '482193' },
          { name: 'BRANCH', value: 'ا'.repeat(25) },
        ],
      },
    );
    testMatch.same(
      sent.results.map((r) => r.messageId),
      ['86520001', '86520002'],
    );
  });

  test('[sms-t1680] a template SMS.ir cannot take is refused before the call', async () => {
    const sms = await connected();
    const templates: SmsTemplate[] = [
      { id: 'rental-ready', data: { CODE: '4821' } },
      { id: '0', data: { CODE: '4821' } },
      { id: '123456' },
      { id: '123456', data: {} },
      { id: '123456', data: { CODE: '1'.repeat(26) } },
    ];
    for (const template of templates) {
      assert.equal(await refusalOf(sms, { to: ALI, template }), 'template');
    }
    const sendAt = new Date(Date.now() + DAY_MS);
    const template = { id: '123456', data: { CODE: '4821' } };
    assert.equal(await refusalOf(sms, { to: ALI, template, sendAt }), 'send-at');
  });

  test('[sms-t1681] refused before the call: a sender, a text without a line, a number that is no Iranian mobile, a validity', async () => {
    const sms = await connected();
    const bare = SmsSmsir.named('bare').configure({ apiKey: 'k', baseUrl: api.url() }).attach();
    await bare.connect();
    for (const from of ['Velo', '10004346', '+982100000000']) {
      assert.equal(await refusalOf(sms, { to: ALI, text: 'Hi', from }), 'from');
    }
    assert.equal(await refusalOf(bare, { to: ALI, text: 'Hi' }), 'from');
    for (const to of ['+447700900123', '+982100000000', '+98912000000']) {
      assert.equal(await refusalOf(sms, { to: [ALI, to], text: 'Hi' }), 'to');
    }
    assert.equal(await refusalOf(sms, { to: ALI, text: 'Hi', validityMs: HOUR_MS }), 'validity');
  });

  test('[sms-t1682] a text goes to at most 100 recipients', async () => {
    const sms = await connected();
    const many = Array.from(
      { length: SMS_SMSIR_MAX_RECIPIENTS + 1 },
      (_, i) => `+98912000${String(i).padStart(4, '0')}`,
    );
    assert.equal(await refusalOf(sms, { to: many, text: 'Hi' }), 'to');
    const sent = await sms.send({ to: many.slice(1), text: 'Hi' });
    assert.equal(sent.accepted.length, SMS_SMSIR_MAX_RECIPIENTS);
  });
});

describe('the answer', () => {
  test('[sms-t1683] 0 is a number in the blacklist, null a wrong number or text; the others are accepted', async () => {
    const sms = await connected();
    api.next.push(idsOf(0, 86522023, null));
    const sent = await sms.send({ to: [ALI, SARA, REZA], text: 'Hi' });
    testMatch.same(sent.accepted, [SARA]);
    testMatch.same(
      sent.results.map((r) => r.reason),
      ['blacklisted', undefined, 'invalid-number-or-text'],
    );
    assert.equal(sent.results[1]?.messageId, '86522023');
  });

  test('[sms-t1684] a send whose every recipient is refused fails, all refused', async () => {
    const sms = await connected();
    api.next.push(idsOf(0, null));
    const e = await testTool.rejectionOf(sms.send({ to: [ALI, SARA], text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    assert.equal(e.params['reason'], 'blacklisted');
    testMatch.same(outcomesOf(e)['refused'], [ALI, SARA]);
  });

  test('[sms-t1685] a list of another length, or without one, leaves every recipient unknown', async () => {
    const sms = await connected();
    const replies: TestHttpReply[] = [
      idsOf(),
      idsOf(86522023),
      idsOf(86522023, 86522024, 86522025),
      idsOf('x', -1),
      idsOf(0, 'x'),
      answerOf(1, null, 200),
      answerOf(1, { packId: PACK_ID }, 200),
    ];
    for (const reply of replies) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: [ALI, SARA], text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(reply));
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], [ALI, SARA]);
    }
    // One entry that says nothing, beside an accepted one.
    api.next.push(idsOf(86522023, 'x'));
    const sent = await sms.send({ to: [ALI, SARA], text: 'Hi' });
    testMatch.same(sent.accepted, [ALI]);
    assert.equal(sent.results[1]?.reason, 'not-answered');
  });

  test('[sms-t1686] without a pack id the message id is the one of the first accepted recipient', async () => {
    const sms = await connected();
    api.next.push(answerOf(1, { messageIds: [0, 86522024] }, 200));
    const sent = await sms.send({ to: [ALI, SARA], text: 'Hi' });
    assert.equal(sent.messageId, '86522024');
  });

  test('[sms-t1690] a template: a refused number is a refused result, an answer without an id unknown, no credit stops the send', async () => {
    const sms = await connected();
    const template = { id: '123456', data: { CODE: '4821' } };
    byNumber.set('9120000002', answerOf(115));
    byNumber.set('9120000003', answerOf(104));
    const sent = await sms.send({ to: [ALI, SARA, REZA], template });
    testMatch.same(sent.accepted, [ALI]);
    testMatch.same(
      sent.results.map((r) => r.reason),
      [undefined, '115', '104'],
    );
    for (const messageId of [undefined, null, 0]) {
      api.next.push(answerOf(1, { messageId, cost: 1 }, 200));
      const e = await testTool.rejectionOf(sms.send({ to: ALI, template }));
      assert.ok(e instanceof SmsProviderError);
      testMatch.same(outcomesOf(e)['unknown'], [ALI]);
    }
    const many = Array.from({ length: 12 }, (_, i) => `+9891200001${String(i).padStart(2, '0')}`);
    for (const number of many) {
      byNumber.set(number.slice(3), answerOf(102));
    }
    const before = api.requests().length;
    const e = await testTool.rejectionOf(sms.send({ to: many, template }));
    assert.ok(e instanceof SmsQuotaError);
    testMatch.same(outcomesOf(e)['unsent'], many);
    assert.ok(api.requests().length - before <= 4);
  });
});

describe('errors', () => {
  test('[sms-t1687] the code of the answer first (also in a 200), then the status', async () => {
    const sms = await connected();
    const codes: [readonly number[], SmsErrorClass][] = [
      [[10, 11, 12, 13, 14, 119, 123], SmsAuthenticationError],
      [[20, 102, 118], SmsQuotaError],
      [[104], SmsInvalidNumberError],
      [
        [101, 103, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117],
        SmsRejectedError,
      ],
      [[0], SmsProviderError],
    ];
    const cases: [TestHttpReply, SmsErrorClass, string | undefined][] = [
      ...codes.flatMap(([list, cls]) =>
        list.flatMap((code): [TestHttpReply, SmsErrorClass, string][] => [
          [answerOf(code), cls, String(code)],
          [answerOf(code, null, 200), cls, String(code)],
        ]),
      ),
      // Unknown to the docs: by the status, and never a success in a 200.
      [answerOf(999, null, 200), SmsProviderError, '999'],
      [answerOf(999, null, 500), SmsProviderError, '999'],
      [answerOf(999), SmsRejectedError, '999'],
      // The success code under an error status is no success.
      [answerOf(1, { messageIds: [1] }, 500), SmsProviderError, undefined],
      [{ status: 401 }, SmsAuthenticationError, undefined],
      [{ status: 429 }, SmsQuotaError, undefined],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError, undefined],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError, undefined],
      [{ status: 200, body: '<html></html>' }, SmsProviderError, 'not-answered'],
      [{ status: 200, body: {} }, SmsProviderError, 'not-answered'],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ALI, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1688] a timeout and a 5xx leave the recipients unknown, and nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const answers: FakeAnswer[] = [
      'hang',
      answerOf(0, null, 500),
      answerOf(0, null, 200),
      { status: 502, body: 'Bad Gateway' },
      { status: 503 },
    ];
    for (const answer of answers) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: [ALI, SARA], text: 'Hi' }));
      testMatch.same(outcomesOf(e)['unknown'], [ALI, SARA], JSON.stringify(answer));
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1689] a server nothing listens on fails the send as unavailable, the recipient unsent', async () => {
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

  test('[sms-t1691] the API key is in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const answers: FakeAnswer[] = [
      answerOf(10, null, 401),
      answerOf(10, null, 200),
      { status: 500 },
      'hang',
    ];
    const template = { id: '123456', data: { CODE: '4821' } };
    for (const answer of answers) {
      for (const run of [
        () => sms.send({ to: ALI, text: 'Hi' }),
        () => sms.send({ to: ALI, template }),
        () => sms.ping(),
      ]) {
        api.next.push(answer);
        const e = await testTool.rejectionOf(run);
        const text = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
        assert.equal(text.includes(KEYS.apiKey), false, String(e));
      }
    }
  });
});

describe('ping', () => {
  test('[sms-t1692] reads the credit; a refused key fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.url, '/v1/credit');
    assert.equal(request.headers['x-api-key'], KEYS.apiKey);
    api.next.push(answerOf(10, null, 401), answerOf(11, null, 200));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t1693] no API key, or a line that is no number, stops the connect', async () => {
    const none = SmsSmsir.named('no-key').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.smsir.missing-credentials',
    );
    for (const [index, lineNumber] of ['+983000450500', 'Velo', '', '1'.repeat(16)].entries()) {
      const sms = SmsSmsir.named(`line-${String(index)}`)
        .configure({ apiKey: 'k', lineNumber })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.smsir.wrong-line-number',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1696] the config, the address and the limit', () => {
    assert.equal(SMS_SMSIR_CONFIG, 'leyyo.sms.smsir.SmsSmsirConfig');
    assert.equal(typeof SmsSmsirConfig, 'function');
    assert.equal(SMS_SMSIR_BASE_URL, 'https://api.sms.ir/v1');
    assert.equal(SMS_SMSIR_MAX_RECIPIENTS, 100);
  });

  test('[sms-t1697] SMS.ir documents no delivery webhook, so the driver reads no reports', async () => {
    const sms = await connected();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: '{}' })),
      'leyyo.sms.report.unsupported',
    );
  });
});
