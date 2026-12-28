import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { inspect } from 'node:util';
import { BaseError, config, envSource, provider } from '@leyyo/core';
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
  SMS_PRIMOTEXTO_BASE_URL,
  SMS_PRIMOTEXTO_CONFIG,
  SmsPrimotexto,
  type SmsPrimotextoOptions,
} from '@leyyo/sms-primotexto';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, SEND_PATH, sentOf, statsOf } from './primotexto-api.ts';

/** The answers of some numbers, whatever the order the calls come in. */
const byNumber = new Map<string, Exclude<FakeAnswer, 'hang'>>();

const api = useFakeApi((request) =>
  request.method === 'GET'
    ? statsOf()
    : (byNumber.get(String(bodyOf(request)['number'])) ?? sentOf(api.delivered)),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
  byNumber.clear();
});

const ANNA = '+447700900123';
const BEN = '+447700900456';
const CLEO = '+12025550142';

/** A Primotexto connection to the fake, open. */
async function connected(extra: Partial<SmsPrimotextoOptions> = {}): Promise<SmsPrimotexto> {
  attachFetch();
  const sms = SmsPrimotexto.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

describe('the request', () => {
  test('[sms-t1302] one JSON body per recipient, the API key only in its header; the id of each', async () => {
    const before = api.requests().length;
    const sms = await connected({ campaignName: 'Codes', category: 'codes' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    byNumber.set(ANNA, { body: { creditsUsed: 1, snapshotId: '386479' } });
    byNumber.set(BEN, { body: { creditsUsed: 1, snapshotId: 386480 } });
    const sent = await sms.send({
      to: [ANNA, BEN],
      text: 'Votre vélo est réservé',
      from: 'Velo',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, SEND_PATH);
      assert.equal(request.headers['x-primotexto-apikey'], KEYS.apiKey);
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
      assert.ok(!request.text.includes(KEYS.apiKey));
    }
    testMatch.same(bodyOf(requests.find((r) => bodyOf(r)['number'] === ANNA)), {
      number: ANNA,
      message: 'Votre vélo est réservé',
      sender: 'Velo',
      campaignName: 'Codes',
      category: 'codes',
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId, r.segments]),
      [
        [ANNA, true, '386479', 1],
        [BEN, true, '386480', 1],
      ],
    );
  });

  test('[sms-t1303] a send time goes in epoch milliseconds, marketing to its own address; no sender leaves it out', async () => {
    const sms = await connected({ messageType: 'marketing' });
    const before = api.requests().length;
    const sendAt = new Date(Date.now() + 86_400_123);
    await sms.send({ to: ANNA, text: 'Hi', sendAt });
    const [request] = api.requests().slice(before);
    assert.equal(request?.url, '/v2/marketing/messages/send');
    testMatch.same(bodyOf(request), { number: ANNA, message: 'Hi', date: sendAt.getTime() });
  });

  test('[sms-t1304] a text outside GSM-7 is refused, as its characters would be replaced; shouldReplaceChars sends it and counts it as GSM-7', async () => {
    const sms = await connected();
    const before = api.requests().length;
    // 100 characters: two parts as UCS-2, one as GSM-7.
    const text = `ê🚲€${'a'.repeat(97)}`;
    const e = await testTool.rejectionOf(sms.send({ to: ANNA, text }));
    assert.ok(e instanceof SmsInvalidError);
    assert.equal(e.params['field'], 'text');
    assert.equal(api.requests().length, before);
    const loose = SmsPrimotexto.named('loose')
      .configure({ ...KEYS, baseUrl: api.url(), shouldReplaceChars: true })
      .attach();
    await loose.connect();
    const sent = await loose.send({ to: ANNA, text });
    assert.equal(sent.results[0]?.segments, 1);
    // As it was given: Primotexto replaces the characters.
    assert.equal(bodyOf(api.requests().at(-1))['message'], text);
  });

  test('[sms-t1305] refused before the call: a sender that is not 3 to 11 letters and digits, a template, a validity', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const base = { to: ANNA, text: 'Hi' };
    const cases: [string, Parameters<SmsPrimotexto['send']>[0]][] = [
      ['from', { ...base, from: 'Ve' }],
      ['from', { ...base, from: 'Velo Rent' }],
      ['from', { ...base, from: '36111' }],
      ['from', { ...base, from: '+447700900789' }],
      ['template', { to: ANNA, template: { id: 'rental-ready' } }],
      ['validity', { ...base, validityMs: 60 * 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('the answer', () => {
  test('[sms-t1306] a recipient Primotexto did not take is a refused result with its code; all of them fail the send', async () => {
    const sms = await connected();
    byNumber.set(BEN, errorOf(12));
    byNumber.set(CLEO, errorOf(91));
    const sent = await sms.send({ to: [BEN, ANNA, CLEO], text: 'Hi' });
    testMatch.same(sent.accepted, [ANNA]);
    testMatch.same(sent.refused, [BEN, CLEO]);
    testMatch.same(
      sent.results.map((r) => r.reason ?? null),
      ['12', null, '91'],
    );
    const e = await testTool.rejectionOf(sms.send({ to: [BEN, CLEO], text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    testMatch.same(outcomesOf(e)['refused'], [BEN, CLEO]);
  });

  test('[sms-t1307] an answer without an id is no success: unknown, and a code in a 200 its class', async () => {
    const sms = await connected();
    const cases: [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string][] = [
      [{ body: { creditsUsed: 1 } }, SmsProviderError, 'unknown'],
      [{ body: { snapshotId: '' } }, SmsProviderError, 'unknown'],
      [{ body: [] }, SmsProviderError, 'unknown'],
      [{ body: '<html></html>' }, SmsProviderError, 'unknown'],
      [errorOf(999, 200), SmsProviderError, 'unknown'],
      [errorOf(71, 200), SmsQuotaError, 'unsent'],
      [errorOf(11, 200), SmsInvalidNumberError, 'refused'],
    ];
    for (const [reply, cls, outcome] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ANNA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      testMatch.same(outcomesOf(e)[outcome], [ANNA], JSON.stringify(reply));
    }
  });
});

describe('errors', () => {
  test('[sms-t1308] the code of the answer first, then the status', async () => {
    const sms = await connected();
    const codes: [readonly number[], SmsErrorClass][] = [
      [[10, 11, 13, 14, 19], SmsInvalidNumberError],
      [[44, 71, 76], SmsQuotaError],
      [[70, 72, 92, 93], SmsAuthenticationError],
      [[12, 20, 21, 22, 23, 30, 31, 32, 40, 41, 45, 61, 62, 73, 90, 91], SmsRejectedError],
      // Not a code of a send: the status says it was refused.
      [[60, 999], SmsRejectedError],
    ];
    const cases: [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string | undefined][] = codes.flatMap(
      ([list, cls]) =>
        list.map((code): [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string] => [
          errorOf(code),
          cls,
          String(code),
        ]),
    );
    cases.push(
      [{ status: 401 }, SmsAuthenticationError, undefined],
      [{ status: 400, body: 'Bad Request' }, SmsRejectedError, undefined],
      [{ status: 429 }, SmsQuotaError, undefined],
      // The code as text, in a body that names no JSON.
      [{ status: 400, body: '{"code":"72"}' }, SmsAuthenticationError, '72'],
    );
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ANNA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1309] a 5xx and a timeout leave the recipient unknown and are sent once; an account error stops the rest unsent; no error shows the key', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const cases: [FakeAnswer, SmsErrorClass, string][] = [
      [{ status: 500 }, SmsProviderError, 'unknown'],
      [{ status: 503 }, SmsUnavailableError, 'unknown'],
      [{ status: 504 }, SmsTimeoutError, 'unknown'],
      ['hang', SmsTimeoutError, 'unknown'],
      [errorOf(71), SmsQuotaError, 'unsent'],
      [{ status: 401 }, SmsAuthenticationError, 'unsent'],
    ];
    for (const [answer, cls, outcome] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANNA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${String(e)}`);
      testMatch.same(outcomesOf(e)[outcome], [ANNA], JSON.stringify(answer));
      assert.equal(api.requests().length, before + 1);
      assert.ok(!inspect(e, { depth: 10, showHidden: true }).includes(KEYS.apiKey));
    }
  });

  test('[sms-t1310] ping reads the statistics of the account; a refused key fails it; no API key stops the connect', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.url, '/v2/account/stats');
    assert.equal(request.headers['x-primotexto-apikey'], KEYS.apiKey);
    api.next.push({ status: 401 });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push(errorOf(70, 200));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
    const none = SmsPrimotexto.named('no-key').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.primotexto.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t1316] the config reads SMS_PRIMOTEXTO_*; the address', () => {
    assert.equal(SMS_PRIMOTEXTO_CONFIG, 'leyyo.sms.primotexto.SmsPrimotextoConfig');
    assert.equal(SMS_PRIMOTEXTO_BASE_URL, 'https://api.primotexto.com');
    vi.stubEnv('SMS_PRIMOTEXTO_API_KEY', 'velo');
    vi.stubEnv('SMS_PRIMOTEXTO_MESSAGE_TYPE', 'marketing');
    vi.stubEnv('SMS_PRIMOTEXTO_SHOULD_REPLACE_CHARS', 'true');
    vi.stubEnv('SMS_PRIMOTEXTO_CAMPAIGN_NAME', 'Codes');
    const sms = SmsPrimotexto.configure(SMS_PRIMOTEXTO_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(sms.$leyyo.options(), {
      apiKey: 'velo',
      messageType: 'marketing',
      shouldReplaceChars: true,
      campaignName: 'Codes',
    });
  });
});
