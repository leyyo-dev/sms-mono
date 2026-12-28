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
  type SmsRecipientOutcomes,
} from '@leyyo/sms';
import {
  SMS_1S2U_BASE_URL,
  SMS_1S2U_CONFIG,
  SMS_1S2U_MAX_PARTS,
  Sms1s2u,
  Sms1s2uConfig,
  type Sms1s2uOptions,
} from '@leyyo/sms-1s2u';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf, formOf, idOf, KEYS, sentOf } from './1s2u-api.ts';

/** The answers of single numbers, over the usual one. */
const byNumber = new Map<string, TestHttpReply>();

const api = useFakeApi((request) => byNumber.get(formOf(request)['mno'] ?? '') ?? sentOf(request));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
});

/** A 1s2u connection to the fake, open. */
async function connected(extra: Partial<Sms1s2uOptions> = {}): Promise<Sms1s2u> {
  attachFetch();
  const sms = Sms1s2u.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

/** What became of the recipients of a failed send. */
function outcomesOf(e: unknown): SmsRecipientOutcomes {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as SmsRecipientOutcomes;
}

const TO = '+447700900123';

describe('the request', () => {
  test('[sms-t1417] one form request per recipient, the credentials only in the body; an id each', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect, nor at ping: the balance may be read twice a minute only.
    await sms.ping();
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', TO],
      text: 'Your bike waits & is ready + clean.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.path, '/bulksms');
      assert.ok(!request.url.includes(KEYS.password));
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
      assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
    }
    testMatch.same(formOf(requests.find((r) => formOf(r)['mno'] === '447700900123')), {
      username: KEYS.username,
      password: KEYS.password,
      mt: '0',
      sid: 'Velo',
      msg: 'Your bike waits & is ready + clean.',
      mno: '447700900123',
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId, r.segments]),
      [
        ['+12025550142', true, idOf('12025550142'), 1],
        [TO, true, idOf('447700900123'), 1],
      ],
    );
  });

  test('[sms-t1418] another language goes as Unicode in hexadecimal, also letters of the GSM alphabet', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: TO, text: 'اختبار' });
    await sms.send({ to: TO, text: 'Café' });
    await sms.send({ to: TO, text: 'Hi 🚲' });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => [formOf(r)['mt'], formOf(r)['msg']]),
      [
        ['1', '0627062E062A062806270631'],
        ['1', '00430061006600E9'],
        ['1', '004800690020D83DDEB2'],
      ],
    );
  });

  test('[sms-t1419] the parts as 1s2u sends them, at most 5: plain, Unicode, and a GSM text sent as Unicode', async () => {
    const sms = await connected();
    for (const [text, segments] of [
      ['a'.repeat(160), 1],
      ['a'.repeat(161), 2],
      ['a'.repeat(153 * SMS_1S2U_MAX_PARTS), 5],
      ['é'.repeat(70), 1],
      ['é'.repeat(71), 2],
      ['é'.repeat(67 * SMS_1S2U_MAX_PARTS), 5],
      ['я'.repeat(67 * SMS_1S2U_MAX_PARTS), 5],
    ] as const) {
      const sent = await sms.send({ to: TO, text });
      assert.equal(sent.results[0]?.segments, segments, `${text.slice(0, 1)} ${String(segments)}`);
    }
    const before = api.requests().length;
    for (const text of ['a'.repeat(766), 'é'.repeat(336), 'я'.repeat(336)]) {
      const e = await testTool.rejectionOf(sms.send({ to: TO, text }));
      assert.ok(e instanceof SmsInvalidError);
      assert.equal(e.params['field'], 'text');
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t1420] a phone number as the sender keeps its +, a short code goes as it is', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: TO, text: 'Hi', from: '+12025550100' });
    await sms.send({ to: TO, text: 'Hi', from: '12345' });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => formOf(r)['sid']),
      ['+12025550100', '12345'],
    );
  });

  test('[sms-t1421] refused before the call: no sender, a template, a send time, a validity', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const from = 'Velo';
    const cases: [string, Parameters<Sms1s2u['send']>[0]][] = [
      ['from', { to: TO, text: 'Hi' }],
      ['template', { to: TO, from, template: { id: 'rental-ready' } }],
      ['send-at', { to: TO, from, text: 'Hi', sendAt: new Date(Date.now() + 60_000) }],
      ['validity', { to: TO, from, text: 'Hi', validityMs: 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('the recipients', () => {
  const to = [TO, '+447700900456', '+447700900789'];

  test('[sms-t1422] a refused number is a refused result with its code, the others are sent', async () => {
    const sms = await connected();
    byNumber.set('447700900456', answerOf('0041'));
    byNumber.set('447700900789', answerOf('ERROR: 0042'));
    const sent = await sms.send({ to, text: 'Hi' });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.reason ?? null]),
      [
        [TO, true, null],
        ['+447700900456', false, '0041'],
        ['+447700900789', false, '0042'],
      ],
    );
  });

  test('[sms-t1423] every number refused fails with the class of the code', async () => {
    const sms = await connected();
    for (const number of to) {
      byNumber.set(number.slice(1), answerOf('0041'));
    }
    const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
    assert.ok(e instanceof SmsInvalidNumberError);
    assert.equal(e.params['reason'], '0041');
    testMatch.same(outcomesOf(e).refused, to);
  });

  test('[sms-t1424] an error of the account stops the send and says what became of each number', async () => {
    const sms = await connected();
    byNumber.set('447700900456', answerOf('0020'));
    byNumber.set('447700900789', answerOf('Service Unavailable', 503));
    const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
    assert.ok(e instanceof SmsQuotaError || e instanceof SmsUnavailableError, String(e));
    testMatch.same(outcomesOf(e), {
      accepted: [TO],
      refused: [],
      unknown: ['+447700900789'],
      unsent: ['+447700900456'],
    });
  });
});

describe('errors', () => {
  test('[sms-t1425] the code first (in a 200), then the status; 00, 000 and 0000 are told apart', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass, string?][] = [
      [answerOf('0000'), SmsUnavailableError, '0000'],
      [answerOf('000'), SmsRejectedError, '000'],
      [answerOf('00'), SmsAuthenticationError, '00'],
      [answerOf('0020'), SmsQuotaError, '0020'],
      [answerOf('0030'), SmsRejectedError, '0030'],
      [answerOf('0041'), SmsInvalidNumberError, '0041'],
      [answerOf('0042'), SmsInvalidNumberError, '0042'],
      [answerOf('0050'), SmsRejectedError, '0050'],
      [answerOf('0051'), SmsRejectedError, '0051'],
      [answerOf('0060'), SmsRejectedError, '0060'],
      [answerOf(' 0020\r\n'), SmsQuotaError, '0020'],
      [answerOf('ERROR: 00'), SmsAuthenticationError, '00'],
      [answerOf('error 0020'), SmsQuotaError, '0020'],
      [answerOf('0099'), SmsProviderError, '0099'],
      [answerOf('0020', 400), SmsQuotaError, '0020'],
      [answerOf('Forbidden', 403), SmsAuthenticationError],
      [answerOf('Too Many Requests', 429), SmsQuotaError],
      [answerOf('Internal Server Error', 500), SmsProviderError],
      [answerOf('Bad Gateway', 502), SmsUnavailableError],
      [answerOf('Gateway Timeout', 504), SmsTimeoutError],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: TO, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply.body));
    }
  });

  test('[sms-t1426] an answer that is neither an id nor a code is unknown, never a success', async () => {
    const sms = await connected();
    for (const body of ['', 'OK', 'OK:', '<html>OK: 1</html>', 'OK: 1 2']) {
      api.next.push(answerOf(body));
      const e = await testTool.rejectionOf(sms.send({ to: TO, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, `${body}: ${String(e)}`);
      testMatch.same(outcomesOf(e).unknown, [TO]);
    }
  });

  test('[sms-t1427] a 5xx, 0000 and a timeout are unknown; nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const before = api.requests().length;
    for (const next of [answerOf('Service Unavailable', 503), answerOf('0000'), 'hang'] as const) {
      api.next.push(next);
      const e = await testTool.rejectionOf(sms.send({ to: TO, text: 'Hi' }));
      testMatch.same(outcomesOf(e).unknown, [TO]);
    }
    assert.equal(api.requests().length, before + 3);
  });

  test('[sms-t1428] a server nothing listens on fails the send as unavailable, its message unsent', async () => {
    // A port that was free a moment ago: refused, unlike the ports fetch itself blocks.
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');
    const sms = await connected({ baseUrl: `http://127.0.0.1:${String(port)}` });
    const e = await testTool.rejectionOf(sms.send({ to: TO, text: 'Hi' }));
    assert.ok(e instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(e).unsent, [TO]);
  });

  test('[sms-t1429] no credentials stop the connect; the password is in no error', async () => {
    attachFetch();
    for (const [name, options] of [
      ['no-username', { username: ' ', password: 'velo-pass' }],
      ['no-password', { username: 'velo', password: '' }],
    ] as const) {
      const empty = Sms1s2u.named(name)
        .configure({ ...options, baseUrl: api.url() })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(empty.connect()),
        'leyyo.sms.sms-1s2u.missing-credentials',
      );
    }
    const sms = await connected({ callTimeoutMs: 200 });
    for (const next of [answerOf('00'), answerOf('00', 401), 'hang'] as const) {
      api.next.push(next);
      const e = await testTool.rejectionOf(sms.send({ to: TO, text: 'Hi' }));
      assert.ok(!inspect(e, { depth: 10, showHidden: true }).includes(KEYS.password));
    }
  });
});

describe('package', () => {
  test('[sms-t1430] the config and the address', () => {
    assert.equal(SMS_1S2U_CONFIG, 'leyyo.sms.sms-1s2u.Sms1s2uConfig');
    assert.equal(typeof Sms1s2uConfig, 'function');
    assert.equal(SMS_1S2U_BASE_URL, 'https://api.1s2u.io');
    assert.equal(SMS_1S2U_MAX_PARTS, 5);
  });
});
