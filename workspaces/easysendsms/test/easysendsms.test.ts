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
  SMS_EASYSENDSMS_BASE_URL,
  SMS_EASYSENDSMS_CONFIG,
  SMS_EASYSENDSMS_MAX_SEGMENTS,
  SmsEasysendsms,
  SmsEasysendsmsConfig,
  type SmsEasysendsmsOptions,
} from '@leyyo/sms-easysendsms';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { bodyOf, closedUrl, errorOf, idsOf, KEYS, SEND_PATH, sentOf } from './easysendsms-api.ts';

/** The numbers the fake refuses or fails, whatever the order the calls come in. */
const byNumber = new Map<string, Exclude<FakeAnswer, 'hang'>>();

const api = useFakeApi((request) =>
  request.path === '/v1/rest/sms/balance'
    ? { status: 200, body: { balance: 247 } }
    : (byNumber.get(String(bodyOf(request)['to'])) ?? sentOf(request)),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
});

const ADA = '+12025550142';
const BEN = '+12025550143';
const EVE = '+447700900123';

/** An EasySendSMS connection to the fake, open. */
async function connected(extra: Partial<SmsEasysendsmsOptions> = {}): Promise<SmsEasysendsms> {
  attachFetch();
  const sms = SmsEasysendsms.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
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
  test('[sms-t1434] one JSON call per recipient, the key only in its header, the id of each', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [ADA, EVE],
      text: 'Your bike is ready',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, SEND_PATH);
      assert.equal(request.headers['apikey'], KEYS.apiKey);
      assert.match(request.headers['content-type'] ?? '', /^application\/json/);
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
    }
    const own = requests.map(bodyOf).find((b) => b['to'] === '12025550142');
    testMatch.same(own, {
      from: 'Velo',
      to: '12025550142',
      text: 'Your bike is ready',
      type: '0',
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId]),
      [
        [ADA, true, '69991a73-a560-429f-9c5a-12025550142'],
        [EVE, true, '69991a73-a560-429f-9c5a-447700900123'],
      ],
    );
  });

  test('[sms-t1435] a UCS-2 text has type 1; a phone sender keeps its plus sign', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: ADA, text: 'Bisikletiniz şubede', from: '+447700900456' });
    const [body] = api.requests().slice(before).map(bodyOf);
    assert.equal(body?.['type'], '1');
    assert.equal(body['text'], 'Bisikletiniz şubede');
    assert.equal(body['from'], '+447700900456');
  });

  test('[sms-t1436] a send time goes in UTC, whole seconds, rounded up', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const year = String(new Date().getUTCFullYear() + 1);
    await sms.send({ to: ADA, text: 'Hi', sendAt: new Date(`${year}-03-15T12:59:59.001+03:00`) });
    await sms.send({ to: ADA, text: 'Hi', sendAt: new Date(`${year}-03-15T10:00:00.000Z`) });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => bodyOf(r)['scheduled']),
      [`${year}-03-15T10:00:00Z`, `${year}-03-15T10:00:00Z`],
    );
  });

  test('[sms-t1437] refused before the call: no sender, a template, a text of more than 5 parts, a validity', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const to = ADA;
    const from = 'Velo';
    const cases: [string, Parameters<SmsEasysendsms['send']>[0]][] = [
      ['from', { to, text: 'Hi' }],
      ['template', { to, from, template: { id: 'rental-ready' } }],
      ['text', { to, from, text: 'a'.repeat(153 * SMS_EASYSENDSMS_MAX_SEGMENTS + 1) }],
      ['text', { to, from, text: 'ş'.repeat(67 * SMS_EASYSENDSMS_MAX_SEGMENTS + 1) }],
      ['validity', { to, from, text: 'Hi', validityMs: 60 * 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ to, from, text: 'a'.repeat(153 * SMS_EASYSENDSMS_MAX_SEGMENTS) });
    assert.equal(api.requests().length, before + 1);
  });
});

describe('the answer', () => {
  test('[sms-t1438] a number EasySendSMS refuses is a refused result, in either form of its error', async () => {
    const sms = await connected();
    byNumber.set('12025550143', idsOf('ERR: 4012'));
    byNumber.set('447700900123', errorOf(4016));
    const sent = await sms.send({ to: [ADA, BEN, EVE], text: 'Hi' });
    testMatch.same(sent.accepted, [ADA]);
    testMatch.same(
      sent.results.slice(1).map((r) => [r.to, r.isAccepted, r.reason]),
      [
        [BEN, false, 'easysendsms-4012'],
        [EVE, false, 'easysendsms-4016'],
      ],
    );
    byNumber.set('12025550142', idsOf('ERR: 4012'));
    const e = await testTool.rejectionOf(sms.send({ to: ADA, text: 'Hi' }));
    assert.ok(e instanceof SmsInvalidNumberError);
    testMatch.same(outcomesOf(e)['refused'], [ADA]);
  });

  test('[sms-t1439] an answer without an id or a known code is no success: the message is unknown', async () => {
    const sms = await connected();
    const answers = [
      idsOf(),
      idsOf('69991a73-a560-429f-9c5a-3251dc1522bb'),
      idsOf('OK:'),
      idsOf(4012),
      idsOf('ERR: 4999'),
      { status: 200, body: {} },
      { status: 200, body: '<html></html>' },
      errorOf(4999, 200),
    ];
    for (const answer of answers) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ADA, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(answer));
      testMatch.same(outcomesOf(e)['unknown'], [ADA]);
    }
  });
});

describe('errors', () => {
  test('[sms-t1440] the code first (also in a 200), then the status', async () => {
    const sms = await connected();
    const codes: [readonly number[], number, SmsErrorClass][] = [
      [[4002, 4003], 401, SmsAuthenticationError],
      [[4004, 4005, 4006, 4007], 403, SmsAuthenticationError],
      [[4001, 4010, 4011, 4013, 4014, 4016, 4017], 400, SmsRejectedError],
      [[4012], 400, SmsInvalidNumberError],
      [[4015], 402, SmsQuotaError],
      [[4008], 500, SmsProviderError],
      [[4009], 503, SmsUnavailableError],
    ];
    const cases: [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string | undefined][] = codes.flatMap(
      ([list, status, cls]) =>
        list.flatMap((code): typeof cases => [
          [errorOf(code, status), cls, `easysendsms-${String(code)}`],
          [errorOf(String(code), 200), cls, `easysendsms-${String(code)}`],
        ]),
    );
    cases.push(
      [{ status: 402 }, SmsQuotaError, undefined],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError, undefined],
      [{ status: 415 }, SmsRejectedError, undefined],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError, undefined],
      [{ status: 504 }, SmsTimeoutError, undefined],
      // A text in `error` never becomes the reason.
      [errorOf('no such number 12025550142', 400), SmsRejectedError, undefined],
    );
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ADA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1441] an outcome is told right: not reached is unsent, a 5xx or a timeout unknown; the key is in no error', async () => {
    const off = await connected({ baseUrl: await closedUrl() });
    const away = await testTool.rejectionOf(off.send({ to: ADA, text: 'Hi' }));
    assert.ok(away instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(away)['unsent'], [ADA]);
    const sms = SmsEasysendsms.named('short')
      .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 200 })
      .attach();
    await sms.connect();
    const cases: [FakeAnswer, SmsErrorClass, string][] = [
      [errorOf(4008, 500), SmsProviderError, 'unknown'],
      [errorOf(4009, 503), SmsUnavailableError, 'unknown'],
      ['hang', SmsTimeoutError, 'unknown'],
      [errorOf(4015, 402), SmsQuotaError, 'unsent'],
      [errorOf(4003, 401), SmsAuthenticationError, 'unsent'],
      [errorOf(4014), SmsRejectedError, 'refused'],
    ];
    for (const [answer, cls, outcome] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ADA, text: 'Hi' }));
      const shown = inspect(e, { depth: 20, showHidden: true });
      assert.ok(e instanceof cls, shown);
      testMatch.same(outcomesOf(e)[outcome], [ADA]);
      assert.equal(shown.includes(KEYS.apiKey), false);
      // Never sent again.
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1442] ping reads the balance; over its limit of 2 a minute it passes; a refused key fails it; no API key stops the connect', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.url, '/v1/rest/sms/balance');
    assert.equal(request.headers['apikey'], KEYS.apiKey);
    api.next.push({ status: 429 });
    await sms.ping();
    api.next.push(errorOf(4003, 401));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push(errorOf(4006, 200));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
    const none = SmsEasysendsms.named('no-key').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.easysendsms.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t1447] the config, the address and the limit', () => {
    assert.equal(SMS_EASYSENDSMS_CONFIG, 'leyyo.sms.easysendsms.SmsEasysendsmsConfig');
    assert.equal(typeof SmsEasysendsmsConfig, 'function');
    assert.equal(SMS_EASYSENDSMS_BASE_URL, 'https://restapi.easysendsms.app');
    assert.equal(SMS_EASYSENDSMS_MAX_SEGMENTS, 5);
  });
});
