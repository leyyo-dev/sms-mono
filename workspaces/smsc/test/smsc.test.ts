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
  SMS_SMSC_BASE_URL,
  SMS_SMSC_CONFIG,
  SMS_SMSC_MAX_TEXT,
  SmsSmsc,
  SmsSmscConfig,
  type SmsSmscOptions,
} from '@leyyo/sms-smsc';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf, errorOf, formOf, KEYS, refusedOf, sentOf, takenOf } from './smsc-api.ts';

const api = useFakeApi((request) =>
  request.path === '/sys/balance.php'
    ? { status: 200, body: { balance: '100.50' } }
    : sentOf(request),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An SMSC connection to the fake, open. */
async function connected(extra: Partial<SmsSmscOptions> = {}): Promise<SmsSmsc> {
  attachFetch();
  const sms = SmsSmsc.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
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
  test('[sms-t1396] one form request to every recipient, the key only in the body; one id for all', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: 'Velo' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', TO],
      text: 'Ваш велосипед чекає у відділенні.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/sys/send.php');
    assert.ok(!request.url.includes(KEYS.apiKey));
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
    testMatch.same(formOf(request), {
      apikey: KEYS.apiKey,
      phones: '+12025550142,+447700900123',
      mes: 'Ваш велосипед чекає у відділенні.',
      charset: 'utf-8',
      op: '1',
      sender: 'Velo',
      fmt: '3',
    });
    assert.equal(sent.messageId, '1234');
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.segments]),
      [
        ['+12025550142', true, 1],
        [TO, true, 1],
      ],
    );
  });

  test('[sms-t1397] the login and password without a key; the key alone when both are given', async () => {
    const before = api.requests().length;
    const login = { login: 'velo', password: 'velo-pass' };
    await (await connected({ apiKey: undefined, ...login })).send({ to: TO, text: 'Hi' });
    smses.$testReset();
    await (await connected(login)).send({ to: TO, text: 'Hi' });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => {
          const { apikey, login: user, psw } = formOf(r);
          return [apikey ?? null, user ?? null, psw ?? null];
        }),
      [
        [null, 'velo', 'velo-pass'],
        [KEYS.apiKey, null, null],
      ],
    );
  });

  test('[sms-t1398] sendAt as 0 and a Unix time, rounded up to the second; the validity as hh:mm, up to the minute', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const start = (Math.floor(Date.now() / 1000) + 3600) * 1000;
    const hour = 60 * 60_000;
    for (const [sendAt, validityMs] of [
      [start, 60_000],
      [start + 1, hour + 1],
      [start + 999, 24 * hour],
    ] as const) {
      await sms.send({ to: TO, text: 'Hi', sendAt: new Date(sendAt), validityMs });
    }
    const seconds = start / 1000;
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => [formOf(r)['time'], formOf(r)['valid']]),
      [
        [`0${String(seconds)}`, '00:01'],
        [`0${String(seconds + 1)}`, '01:01'],
        [`0${String(seconds + 1)}`, '24:00'],
      ],
    );
  });

  test('[sms-t1399] a phone number as the sender goes without +; none leaves it to the account', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: TO, text: 'Hi', from: '+12025550100' });
    await sms.send({ to: TO, text: 'Hi' });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => formOf(r)['sender'] ?? null),
      ['12025550100', null],
    );
  });

  test('[sms-t1400] refused before the call: a template, a long text, a validity out of its range', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const day = 24 * 60 * 60_000;
    const cases: [string, Parameters<SmsSmsc['send']>[0]][] = [
      ['template', { to: TO, template: { id: 'rental-ready' } }],
      ['text', { to: TO, text: 'a'.repeat(SMS_SMSC_MAX_TEXT + 1) }],
      ['validity', { to: TO, text: 'Hi', validityMs: 59_999 }],
      ['validity', { to: TO, text: 'Hi', validityMs: day + 1 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ to: TO, text: 'a'.repeat(SMS_SMSC_MAX_TEXT) });
  });

  test('[sms-t1401] SMS only: a text with a prefix of another channel, or one cut at a comment, is refused', async () => {
    const sms = await connected();
    const before = api.requests().length;
    for (const text of [
      '__CALL__: Hi',
      '__VIBER__: Hi',
      ' __bot__: Hi',
      '__PING__',
      '__HLR__',
      '__auth__',
      'Hi\n~~~\nfor the office',
      'Hi\r\n~~~\r\nfor the office',
    ]) {
      const e = await testTool.rejectionOf(sms.send({ to: TO, text }));
      assert.ok(e instanceof SmsInvalidError, `${text}: ${String(e)}`);
      assert.equal(e.params['field'], 'text');
    }
    assert.equal(api.requests().length, before);
    for (const text of ['Say __CALL__: Hi', '__Velo__ is open', 'Hi ~~~ there']) {
      assert.equal((await sms.send({ to: TO, text })).accepted.length, 1);
    }
  });
});

describe('the recipients of an answer', () => {
  const to = [TO, '+447700900456'];

  test('[sms-t1402] some refused with their error or status, matched by number and not by position', async () => {
    const sms = await connected();
    api.next.push(answerOf([takenOf('447700900456'), refusedOf('447700900123', '248', '25')]));
    const sent = await sms.send({ to, text: 'Hi' });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.reason ?? null]),
      [
        [TO, false, 'err-248'],
        ['+447700900456', true, null],
      ],
    );
    api.next.push(answerOf([takenOf('+447700900456'), refusedOf('+447700900123', '0', '23')]));
    assert.equal((await sms.send({ to, text: 'Hi' })).results[0]?.reason, 'status-23');
    // The account's test mode: taken, though it carries an error code.
    api.next.push(answerOf([takenOf('447700900456'), refusedOf('447700900123', '200', '1')]));
    testMatch.same((await sms.send({ to, text: 'Hi' })).accepted, to);
  });

  test('[sms-t1403] every number refused fails with the class of the first one', async () => {
    const sms = await connected();
    const cases: [string, string, SmsErrorClass, string][] = [
      ['249', '22', SmsInvalidNumberError, 'err-249'],
      ['253', '23', SmsRejectedError, 'err-253'],
      ['247', '23', SmsQuotaError, 'err-247'],
      ['', '24', SmsQuotaError, 'status-24'],
    ];
    for (const [error, status, cls, reason] of cases) {
      api.next.push(answerOf([refusedOf('447700900123', error, status)]));
      const e = await testTool.rejectionOf(sms.send({ to: TO, text: 'Hi' }));
      assert.ok(e instanceof cls, `${reason}: ${String(e)}`);
      assert.equal(e.params['reason'], reason);
    }
  });

  test('[sms-t1404] a number left out, or with a code that does not say, is not-answered; unknown when none was accepted', async () => {
    const sms = await connected();
    const first = takenOf('447700900123');
    const uncertain = [
      refusedOf('447700900456', '220', ''),
      refusedOf('447700900456', '245', ''),
      refusedOf('447700900456', '999', ''),
      refusedOf('447700900456', '0', '99'),
    ];
    for (const entries of [[first], ...uncertain.map((u) => [first, u])]) {
      api.next.push(answerOf(entries));
      const sent = await sms.send({ to, text: 'Hi' });
      testMatch.same(sent.accepted, [TO]);
      assert.equal(sent.results[1]?.reason, 'not-answered');
    }
    for (const reply of [
      answerOf([]),
      { status: 200, body: { id: 1234, cnt: 2 } },
      answerOf([refusedOf('447700900123', '248'), refusedOf('447700900456', '220', '')]),
    ]) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, `${JSON.stringify(reply.body)}: ${String(e)}`);
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e).unknown, to);
      testMatch.same(outcomesOf(e).refused, []);
    }
  });

  test('[sms-t1405] the parts of one number are those of SMSC; JSON of another content type is read all the same', async () => {
    const sms = await connected();
    api.next.push({
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: JSON.stringify(answerOf([takenOf('447700900123')], 3).body),
    });
    assert.equal((await sms.send({ to: TO, text: 'Hi' })).results[0]?.segments, 3);
  });
});

describe('errors', () => {
  test('[sms-t1406] the error_code first (in a 200), then the status; an unknown code is a provider error', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass, string?][] = [
      [errorOf(1), SmsRejectedError, '1'],
      [errorOf(2), SmsAuthenticationError, '2'],
      [errorOf(3), SmsQuotaError, '3'],
      [errorOf(4), SmsQuotaError, '4'],
      [errorOf(5), SmsRejectedError, '5'],
      [errorOf(6), SmsRejectedError, '6'],
      [errorOf(7), SmsInvalidNumberError, '7'],
      [errorOf(8), SmsInvalidNumberError, '8'],
      [errorOf(9), SmsQuotaError, '9'],
      [errorOf(42), SmsProviderError, '42'],
      [errorOf(3, 400), SmsQuotaError, '3'],
      // An id does not make an error a success.
      [{ status: 200, body: { error: 'fake', error_code: 8, id: 5 } }, SmsInvalidNumberError, '8'],
      [{ status: 200, body: { error: 'fake', id: 5 } }, SmsProviderError, 'unknown'],
      [{ status: 200, body: { cnt: 1 } }, SmsProviderError],
      [{ status: 200, body: 'OK - 1 SMS, ID - 1234' }, SmsProviderError],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: TO, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply.body));
    }
  });

  test('[sms-t1407] a 5xx and a timeout are unknown; nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const before = api.requests().length;
    for (const next of [{ status: 503, body: 'Service Unavailable' }, 'hang'] as const) {
      api.next.push(next);
      const e = await testTool.rejectionOf(sms.send({ to: TO, text: 'Hi' }));
      testMatch.same(outcomesOf(e).unknown, [TO]);
    }
    assert.equal(api.requests().length, before + 2);
  });

  test('[sms-t1408] a server nothing listens on fails the send as unavailable, its message unsent', async () => {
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

  test('[sms-t1409] no credentials stop the connect; they are in no error', async () => {
    attachFetch();
    for (const [name, options] of [
      ['none', {}],
      ['blank', { apiKey: ' ' }],
      ['no-password', { login: 'velo' }],
      ['no-login', { password: 'velo-pass' }],
    ] as const) {
      const empty = SmsSmsc.named(name)
        .configure({ ...options, baseUrl: api.url() })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(empty.connect()),
        'leyyo.sms.smsc.missing-credentials',
      );
    }
    for (const [options, secret] of [
      [{}, KEYS.apiKey],
      [{ apiKey: undefined, login: 'velo', password: 'velo-pass' }, 'velo-pass'],
    ] as const) {
      smses.$testReset();
      const sms = await connected({ ...options, callTimeoutMs: 200 });
      for (const next of [errorOf(2), errorOf(2, 401), 'hang'] as const) {
        api.next.push(next);
        const e = await testTool.rejectionOf(sms.send({ to: TO, text: 'Hi' }));
        assert.ok(!inspect(e, { depth: 10, showHidden: true }).includes(secret));
      }
    }
  });

  test('[sms-t1410] ping reads the balance; refused credentials in a 200 and an answer without one fail it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.path, '/sys/balance.php');
    testMatch.same(formOf(request), { apikey: KEYS.apiKey, fmt: '3' });
    api.next.push(errorOf(2));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: {} });
    await assert.rejects(sms.ping(), SmsProviderError);
  });
});

describe('package', () => {
  test('[sms-t1411] the config and the address', () => {
    assert.equal(SMS_SMSC_CONFIG, 'leyyo.sms.smsc.SmsSmscConfig');
    assert.equal(typeof SmsSmscConfig, 'function');
    assert.equal(SMS_SMSC_BASE_URL, 'https://smsc.ua');
    assert.equal(SMS_SMSC_MAX_TEXT, 1000);
  });
});
