import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { inspect } from 'node:util';
import { BaseError, provider } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsAuthenticationError,
  SmsInvalidError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsTimeoutError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
} from '@leyyo/sms';
import {
  SMS_SMSPOH_BASE_URL,
  SMS_SMSPOH_CONFIG,
  SmsSmspoh,
  SmsSmspohConfig,
  type SmsSmspohOptions,
} from '@leyyo/sms-smspoh';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, bodyOf, closedUrl, entryOf, errorOf, KEYS, sentOf } from './smspoh-api.ts';

const api = useFakeApi(answerOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

// Made-up numbers of Myanmar, and one of Ofcom's range for drama: they reach nobody.
const ANA = '+959000000001';
const BEN = '+959000000002';
const EVA = '+447700900123';

/** Basic of the account of the tests. */
const BASIC = Buffer.from(`${KEYS.apiKey}:${KEYS.apiSecret}`).toString('base64');

/** An SMSPoh connection to the fake, open. */
async function connected(extra: Partial<SmsSmspohOptions> = {}): Promise<SmsSmspoh> {
  attachFetch();
  const sms = SmsSmspoh.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

describe('the request', () => {
  test('[sms-t1742] a message is one JSON POST per recipient, the credentials only in Basic', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [ANA, EVA],
      text: 'Your bike is ready',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, '/send');
      assert.match(request.headers['content-type'] ?? '', /^application\/json/);
      assert.equal(request.headers.authorization, `Basic ${BASIC}`);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
    }
    testMatch.same(
      requests.map(bodyOf).sort((a, b) => String(b['to']).localeCompare(String(a['to']))),
      [ANA, EVA].map((to) => ({
        to,
        message: 'Your bike is ready',
        from: 'Velo',
        clientReference: 'R-1001',
      })),
    );
    testMatch.same(
      sent.results.map((r) => [r.to, r.messageId]),
      [
        [ANA, 'id-959000000001'],
        [EVA, 'id-447700900123'],
      ],
    );
  });

  test('[sms-t1743] unicode only for a text GSM-7 cannot hold; a numeric sender without its plus', async () => {
    const sms = await connected();
    for (const [text, unicode] of [
      ['Café 5 €', undefined],
      ['မင်္ဂလာပါ', true],
    ] as const) {
      await sms.send({ to: ANA, text });
      assert.equal(bodyOf(api.requests().at(-1))['unicode'], unicode, text);
    }
    for (const [from, sent] of [
      ['+959000000009', '959000000009'],
      ['12345', '12345'],
    ] as const) {
      await sms.send({ to: ANA, text: 'Hi', from });
      assert.equal(bodyOf(api.requests().at(-1))['from'], sent);
    }
  });

  test('[sms-t1744] the options: the callback address, the encryption and the test message', async () => {
    const callbackUrl = 'https://hooks.velo.example/sms/smspoh?secret=hook-9';
    const sms = await connected({ callbackUrl, encryptKey: 'enc-key-77', isTest: true });
    await sms.send({ to: ANA, text: 'Hi' });
    testMatch.same(bodyOf(api.requests().at(-1)), {
      to: ANA,
      message: 'Hi',
      from: 'Velo',
      deliveryReceiptUrl: callbackUrl,
      encrypt: 1,
      encryptKey: 'enc-key-77',
      test: true,
    });
    // The answer repeats the key; no error shows it.
    api.next.push(sentOf(entryOf('959000000001', { status: 'Failed', encryptKey: 'enc-key-77' })));
    const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
    const shown = inspect(e, { depth: 20, showHidden: true });
    assert.equal(shown.includes('enc-key-77') || shown.includes('hook-9'), false);
  });

  test('[sms-t1745] refused before the call: no sender, a template, a send time, a validity', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const to = ANA;
    const from = 'Velo';
    const text = 'Hi';
    const cases: [string, Parameters<SmsSmspoh['send']>[0]][] = [
      ['from', { to, text }],
      ['template', { to, from, template: { id: 'rental-ready' } }],
      ['send-at', { to, from, text, sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', { to, from, text, validityMs: 60 * 60_000 }],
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
  test('[sms-t1746] matched by number, with its parts; a status that says it was not sent is refused', async () => {
    const sms = await connected();
    api.next.push(
      sentOf(
        entryOf('959000000002', { messageId: 'other' }),
        entryOf('09000000001', { messageId: 'own', messageCount: 3 }),
      ),
    );
    const sent = await sms.send({ to: ANA, text: 'Hi' });
    testMatch.same(sent.results, [{ to: ANA, isAccepted: true, messageId: 'own', segments: 3 }]);
    for (const status of ['Rejected', 'Failed', 'Undelivered', 'Error', 'Expired']) {
      api.next.push(sentOf(entryOf('959000000001', { status })));
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      assert.ok(e instanceof SmsRejectedError, status);
      assert.equal(e.params['reason'], status);
      testMatch.same(outcomesOf(e)['refused'], [ANA]);
    }
  });

  test('[sms-t1747] an answer that does not say what became of the number is unknown, never a success', async () => {
    const sms = await connected();
    for (const reply of [
      sentOf(),
      sentOf(null, 'x'),
      sentOf(entryOf('959000000002')),
      sentOf(entryOf('959000000001', { status: '?' })),
      sentOf(entryOf('959000000001', { status: null })),
      sentOf(entryOf('959000000001', { messageId: '' })),
      { status: 200, body: '<html></html>' },
      { status: 201, body: '' },
    ]) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(reply));
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], [ANA]);
    }
  });

  test('[sms-t1748] one refused recipient leaves the others', async () => {
    const sms = await connected();
    api.next.push(errorOf(400));
    const sent = await sms.send({ to: [ANA, BEN], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
  });
});

describe('errors', () => {
  test('[sms-t1749] an outcome is told right, also of an error in a 2xx; nothing is sent again; the credentials are in no error', async () => {
    const off = await connected({ baseUrl: await closedUrl() });
    const away = await testTool.rejectionOf(off.send({ to: ANA, text: 'Hi' }));
    assert.ok(away instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(away)['unsent'], [ANA]);
    const sms = SmsSmspoh.named('short')
      .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 200 })
      .attach();
    await sms.connect();
    const cases: [FakeAnswer, SmsErrorClass, string][] = [
      [errorOf(401), SmsAuthenticationError, 'unsent'],
      [errorOf(403), SmsAuthenticationError, 'unsent'],
      [errorOf(429), SmsQuotaError, 'unsent'],
      [errorOf(422), SmsRejectedError, 'refused'],
      [errorOf(401, 200), SmsAuthenticationError, 'unsent'],
      [errorOf(422, 201), SmsRejectedError, 'refused'],
      [errorOf(500, 200), SmsProviderError, 'unknown'],
      // The status of the answer counts, not the one a proxy left in its body.
      [errorOf(401, 500), SmsProviderError, 'unknown'],
      [errorOf(503), SmsUnavailableError, 'unknown'],
      [errorOf(504), SmsTimeoutError, 'unknown'],
      ['hang', SmsTimeoutError, 'unknown'],
    ];
    for (const [answer, cls, outcome] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      const shown = inspect(e, { depth: 20, showHidden: true });
      assert.ok(e instanceof cls, shown);
      testMatch.same(outcomesOf(e)[outcome], [ANA]);
      assert.equal(shown.includes(KEYS.apiSecret) || shown.includes(BASIC), false);
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1750] ping reads the balance; refused credentials fail it; none stop the connect', async () => {
    const sms = await connected();
    await sms.ping();
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'GET');
    assert.equal(request.url, '/account/get-balance');
    api.next.push({ status: 201, body: { balance: 0, currency: 'MMK' } });
    await sms.ping();
    for (const [reply, cls] of [
      [errorOf(401), SmsAuthenticationError],
      [errorOf(401, 200), SmsAuthenticationError],
      [{ status: 200, body: '<html></html>' }, SmsProviderError],
    ] as const) {
      api.next.push(reply);
      await assert.rejects(sms.ping(), cls);
    }
    for (const [name, wrong] of [
      ['no-key', { apiKey: ' ' }],
      ['no-secret', { apiSecret: '' }],
    ] as const) {
      const none = SmsSmspoh.named(name)
        .configure({ ...KEYS, ...wrong })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.smspoh.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1751] the config and the address', () => {
    assert.equal(SMS_SMSPOH_CONFIG, 'leyyo.sms.smspoh.SmsSmspohConfig');
    assert.equal(typeof SmsSmspohConfig, 'function');
    assert.equal(SMS_SMSPOH_BASE_URL, 'https://v3.smspoh.com/api/rest');
  });
});
