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
} from '@leyyo/sms';
import {
  SMS_KWTSMS_BASE_URL,
  SMS_KWTSMS_CONFIG,
  SMS_KWTSMS_MAX_RECIPIENTS,
  SMS_KWTSMS_MAX_SEGMENTS,
  SmsKwtsms,
  SmsKwtsmsConfig,
  type SmsKwtsmsOptions,
} from '@leyyo/sms-kwtsms';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import {
  answerOf,
  bodyOf,
  closedUrl,
  errorOf,
  KEYS,
  MSG_ID,
  sentOf,
  validOf,
} from './kwtsms-api.ts';

const api = useFakeApi(answerOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

// Obviously made-up Kuwaiti numbers: 9000 00xx.
const NOOR = '+96590000001';
const SAMI = '+96590000002';
const ABROAD = '+447700900123';

/** A kwtSMS connection to the fake, open. */
async function connected(extra: Partial<SmsKwtsmsOptions> = {}): Promise<SmsKwtsms> {
  attachFetch();
  const sms = SmsKwtsms.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'VELO',
    ...extra,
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
  test('[sms-t1456] one recipient goes in one JSON call, the credentials only in its body', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: NOOR,
      text: 'دراجتك جاهزة\nVelo',
      from: 'KWT-SMS',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const [request, ...rest] = api.requests().slice(before);
    assert.equal(rest.length, 0);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/API/send/');
    assert.match(request.headers['content-type'] ?? '', /^application\/json/);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    testMatch.same(bodyOf(request), {
      ...KEYS,
      sender: 'KWT-SMS',
      mobile: '96590000001',
      message: 'دراجتك جاهزة\nVelo',
    });
    assert.equal(sent.messageId, MSG_ID);
    testMatch.same(sent.accepted, [NOOR]);
  });

  test('[sms-t1457] several recipients are validated first, then go in one call', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const sent = await sms.send({ to: [NOOR, SAMI, ABROAD], text: 'Hi' });
    const requests = api.requests().slice(before);
    testMatch.same(
      requests.map((r) => [r.url, bodyOf(r)['mobile']]),
      [
        ['/API/validate/', '96590000001,96590000002,447700900123'],
        ['/API/send/', '96590000001,96590000002,447700900123'],
      ],
    );
    testMatch.same(bodyOf(requests[0]), {
      ...KEYS,
      mobile: '96590000001,96590000002,447700900123',
    });
    testMatch.same(sent.accepted, [NOOR, SAMI, ABROAD]);
    assert.equal(sent.messageId, MSG_ID);
  });

  test('[sms-t1458] refused before the call: a sender, a template, a long text, an emoji, too many recipients, a send time, a validity', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const to = NOOR;
    const from = 'VELO';
    const text = 'Hi';
    const numbers = (count: number, prefix: string): string[] =>
      Array.from({ length: count }, (_, i) => `${prefix}${String(i).padStart(4, '0')}`);
    const cases: [string, Parameters<SmsKwtsms['send']>[0]][] = [
      ['from', { to, text }],
      ['from', { to, text, from: '+96590000009' }],
      ['from', { to, text, from: '12345' }],
      ['template', { to, from, template: { id: 'rental-ready' } }],
      ['text', { to, from, text: 'a'.repeat(153 * SMS_KWTSMS_MAX_SEGMENTS + 1) }],
      ['text', { to, from, text: 'ع'.repeat(67 * SMS_KWTSMS_MAX_SEGMENTS + 1) }],
      ['text', { to, from, text: 'Ready 🚲' }],
      ['text', { to, from, text: 'Ready ❤️' }],
      ['text', { to, from, text: 'Ready 🇰🇼' }],
      ['text', { to, from, text: 'Press 1️⃣' }],
      ['to', { to: numbers(SMS_KWTSMS_MAX_RECIPIENTS + 1, '+9659000'), from, text }],
      // 200 numbers of 13 digits are more than the 2500 characters of `mobile`.
      ['to', { to: numbers(SMS_KWTSMS_MAX_RECIPIENTS, '+491510000'), from, text }],
      ['send-at', { to, from, text, sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', { to, from, text, validityMs: 60 * 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    const most = await sms.send({
      to: numbers(SMS_KWTSMS_MAX_RECIPIENTS, '+9659000'),
      from,
      // `#`, `*` and digits are no emoji on their own.
      text: '#1 * '.padEnd(153 * SMS_KWTSMS_MAX_SEGMENTS, 'a'),
    });
    assert.equal(most.accepted.length, SMS_KWTSMS_MAX_RECIPIENTS);
  });
});

describe('the answer', () => {
  test('[sms-t1459] a number validate refuses is left out of the send and is a refused result', async () => {
    const sms = await connected();
    const before = api.requests().length;
    api.next.push(validOf({ NR: ['447700900123'], ER: ['+96590000002'], OK: ['96590000001'] }));
    const sent = await sms.send({ to: [ABROAD, NOOR, SAMI], text: 'Hi' });
    assert.equal(bodyOf(api.requests().slice(before)[1])['mobile'], '96590000001');
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.reason]),
      [
        [ABROAD, false, 'kwtsms-ERR026'],
        [NOOR, true, undefined],
        [SAMI, false, 'kwtsms-ERR025'],
      ],
    );
    const calls = api.requests().length;
    api.next.push(validOf({ NR: ['447700900123'], ER: ['96590000002'] }));
    const e = await testTool.rejectionOf(sms.send({ to: [SAMI, ABROAD], text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    assert.equal(e.params['reason'], 'kwtsms-ERR025');
    testMatch.same(outcomesOf(e)['refused'], [SAMI, ABROAD]);
    // Nothing was sent.
    assert.equal(api.requests().length, calls + 1);
  });

  test('[sms-t1460] an answer without an id, or with another count of numbers, leaves every recipient unknown', async () => {
    const sms = await connected();
    const to = [NOOR, SAMI];
    for (const answer of [
      sentOf(1),
      sentOf(undefined),
      sentOf(2, ''),
      { status: 200, body: { result: 'OK' } },
    ]) {
      api.next.push(validOf({ OK: ['96590000001', '96590000002'] }), answer);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(answer));
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], to);
    }
    api.next.push(sentOf(0));
    await assert.rejects(sms.send({ to: NOOR, text: 'Hi' }), SmsProviderError);
    // One recipient needs no count.
    api.next.push(sentOf(undefined));
    testMatch.same((await sms.send({ to: NOOR, text: 'Hi' })).accepted, [NOOR]);
  });

  test('[sms-t1461] a validate that fails sends nothing: every recipient is unsent', async () => {
    const sms = await connected();
    const cases: [FakeAnswer, SmsErrorClass][] = [
      [{ status: 500 }, SmsProviderError],
      [{ status: 503 }, SmsUnavailableError],
      [errorOf('ERR003', 403), SmsAuthenticationError],
      [{ status: 200, body: { result: 'OK' } }, SmsProviderError],
    ];
    for (const [answer, cls] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: [NOOR, SAMI], text: 'Hi' }));
      assert.ok(e instanceof cls, JSON.stringify(answer));
      testMatch.same(outcomesOf(e)['unsent'], [NOOR, SAMI]);
      assert.equal(api.requests().length, before + 1);
    }
  });
});

describe('errors', () => {
  test('[sms-t1462] the code first (also in a 200), then the status', async () => {
    const sms = await connected();
    const codes: [readonly string[], SmsErrorClass][] = [
      [['ERR001', 'ERR003', 'ERR004', 'ERR024', 'ERR037'], SmsAuthenticationError],
      [['ERR006', 'ERR025'], SmsInvalidNumberError],
      [['ERR010', 'ERR011', 'ERR013', 'ERR028', 'ERR035'], SmsQuotaError],
      [
        ['ERR002', 'ERR007', 'ERR008', 'ERR009', 'ERR012'].concat([
          'ERR026',
          'ERR027',
          'ERR031',
          'ERR032',
          'ERR036',
        ]),
        SmsRejectedError,
      ],
    ];
    const cases: [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string | undefined][] = codes.flatMap(
      ([list, cls]) =>
        list.flatMap((code): typeof cases => [
          [errorOf(code), cls, `kwtsms-${code}`],
          [errorOf(code, 200), cls, `kwtsms-${code}`],
        ]),
    );
    cases.push(
      // Unknown to the docs.
      [errorOf('ERR099', 200), SmsProviderError, 'kwtsms-ERR099'],
      [{ status: 200, body: { result: 'ERROR' } }, SmsProviderError, 'not-answered'],
      [{ status: 200, body: '<html></html>' }, SmsProviderError, 'not-answered'],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError, undefined],
      [{ status: 429 }, SmsQuotaError, undefined],
      [{ status: 504 }, SmsTimeoutError, undefined],
    );
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: NOOR, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1463] an outcome is told right: not reached is unsent, a 5xx or a timeout unknown; the credentials are in no error', async () => {
    const off = await connected({ baseUrl: await closedUrl() });
    const away = await testTool.rejectionOf(off.send({ to: NOOR, text: 'Hi' }));
    assert.ok(away instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(away)['unsent'], [NOOR]);
    const sms = SmsKwtsms.named('short')
      .configure({ ...KEYS, baseUrl: api.url(), from: 'VELO', callTimeoutMs: 200 })
      .attach();
    await sms.connect();
    const cases: [FakeAnswer, SmsErrorClass, string][] = [
      [{ status: 500 }, SmsProviderError, 'unknown'],
      [{ status: 503 }, SmsUnavailableError, 'unknown'],
      ['hang', SmsTimeoutError, 'unknown'],
      [errorOf('ERR013'), SmsQuotaError, 'unsent'],
      [errorOf('ERR028'), SmsQuotaError, 'unsent'],
      [errorOf('ERR032'), SmsRejectedError, 'refused'],
    ];
    for (const [answer, cls, outcome] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: NOOR, text: 'Hi' }));
      const shown = inspect(e, { depth: 20, showHidden: true });
      assert.ok(e instanceof cls, shown);
      testMatch.same(outcomesOf(e)[outcome], [NOOR]);
      assert.equal(shown.includes(KEYS.password) || shown.includes(KEYS.username), false);
      // Never sent again.
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1464] ping reads the balance; refused credentials fail it; none stop the connect', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.url, '/API/balance/');
    testMatch.same(bodyOf(request), KEYS);
    api.next.push(errorOf('ERR003', 403));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    for (const [name, wrong] of [
      ['no-username', { username: ' ' }],
      ['no-password', { password: '' }],
    ] as const) {
      const none = SmsKwtsms.named(name)
        .configure({ ...KEYS, ...wrong })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.kwtsms.missing-credentials',
      );
    }
  });

  test('[sms-t1465] kwtSMS posts no delivery reports, so report is not supported', async () => {
    const sms = SmsKwtsms.configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ url: '/sms/kwtsms', headers: {}, body: '' })),
      'leyyo.sms.report.unsupported',
    );
  });
});

describe('package', () => {
  test('[sms-t1468] the config, the address and the limits', () => {
    assert.equal(SMS_KWTSMS_CONFIG, 'leyyo.sms.kwtsms.SmsKwtsmsConfig');
    assert.equal(typeof SmsKwtsmsConfig, 'function');
    assert.equal(SMS_KWTSMS_BASE_URL, 'https://www.kwtsms.com');
    assert.equal(SMS_KWTSMS_MAX_RECIPIENTS, 200);
    assert.equal(SMS_KWTSMS_MAX_SEGMENTS, 7);
  });
});
