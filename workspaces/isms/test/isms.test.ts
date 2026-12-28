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
  SMS_ISMS_BASE_URL,
  SMS_ISMS_CONFIG,
  SMS_ISMS_MAX_RECIPIENTS,
  SmsIsms,
  SmsIsmsConfig,
  type SmsIsmsOptions,
} from '@leyyo/sms-isms';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, bodyOf, closedUrl, entryOf, errorOf, KEYS, sentOf } from './isms-api.ts';

const api = useFakeApi(answerOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

// Numbers of Ofcom's range for drama: they reach nobody.
const ANA = '+447700900123';
const BEN = '+447700900124';
const EVA = '+447700900125';

/** An iSMS connection to the fake, open. */
async function connected(extra: Partial<SmsIsmsOptions> = {}): Promise<SmsIsms> {
  attachFetch();
  const sms = SmsIsms.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

/** An answer, the class its error comes out as and its reason. */
type ErrorCase = readonly [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string | undefined];

describe('the request', () => {
  test('[sms-t1588] a message is one JSON POST, the credentials only in its body', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [ANA, BEN],
      text: 'Your bike is ready',
      from: 'VELO',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const [request, ...rest] = api.requests().slice(before);
    assert.equal(rest.length, 0);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/isms_send_json.php');
    assert.match(request.headers['content-type'] ?? '', /^application\/json/);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    testMatch.same(bodyOf(request), {
      un: KEYS.username,
      pwd: KEYS.password,
      type: '1',
      sendid: 'VELO',
      messages: [
        { dstno: '447700900123', msg: 'Your bike is ready' },
        { dstno: '447700900124', msg: 'Your bike is ready' },
      ],
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.messageId]),
      [
        [ANA, 'id-447700900123'],
        [BEN, 'id-447700900124'],
      ],
    );
  });

  test('[sms-t1589] type 1 only for ASCII, 2 for every other character; the terms only when the option accepts them', async () => {
    const sms = await connected();
    // `é` and `€` are GSM-7, not ASCII.
    for (const [text, type] of [
      ['Hi\n[ok] ~', '1'],
      ['Café', '2'],
      ['5 €', '2'],
      ['单车', '2'],
    ] as const) {
      await sms.send({ to: ANA, text });
      const body = bodyOf(api.requests().at(-1));
      assert.equal(body['type'], type, text);
      assert.equal('agreedterm' in body || 'sendid' in body, false);
    }
    smses.$testReset();
    const agreed = await connected({ agreedTerm: true });
    await agreed.send({ to: ANA, text: 'Hi' });
    assert.equal(bodyOf(api.requests().at(-1))['agreedterm'], 'YES');
  });

  test('[sms-t1590] refused before the call: a sender, a template, a long text, a token, too many recipients, a send time, a validity', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const to = ANA;
    const text = 'Hi';
    const numbers = (count: number): string[] =>
      Array.from({ length: count }, (_, i) => `+4477009001${String(i).padStart(2, '0')}`);
    const cases: [string, Parameters<SmsIsms['send']>[0]][] = [
      ['from', { to, text, from: 'VELO CITY' }],
      ['from', { to, text, from: '+447700900199' }],
      ['template', { to, template: { id: 'rental-ready' } }],
      ['text', { to, text: 'a'.repeat(738) }],
      ['text', { to, text: '单'.repeat(288) }],
      ['text', { to, text: 'é'.repeat(288) }],
      ['text', { to, text: 'Hi %name%' }],
      ['text', { to, text: 'Hi %HPNO%' }],
      ['to', { to: numbers(SMS_ISMS_MAX_RECIPIENTS + 1), text }],
      ['send-at', { to, text, sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', { to, text, validityMs: 60 * 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    const most = await sms.send({
      to: numbers(SMS_ISMS_MAX_RECIPIENTS),
      text: '100% of name%'.padEnd(737, 'a'),
    });
    assert.equal(most.accepted.length, SMS_ISMS_MAX_RECIPIENTS);
  });

  test("[sms-t1591] the parts follow iSMS's own count", async () => {
    const sms = await connected();
    for (const [text, segments] of [
      ['a'.repeat(153), 1],
      ['a'.repeat(154), 2],
      ['a'.repeat(299), 2],
      ['a'.repeat(300), 3],
      ['a'.repeat(737), 5],
      ['单'.repeat(63), 1],
      ['单'.repeat(64), 2],
      ['单'.repeat(287), 5],
    ] as const) {
      const sent = await sms.send({ to: ANA, text });
      assert.equal(sent.results[0]?.segments, segments, String(text.length));
    }
  });
});

describe('the answer', () => {
  test('[sms-t1592] matched by number, not by position; a refused one keeps its code, a missing one is not-answered', async () => {
    const sms = await connected();
    api.next.push(sentOf(entryOf('447700900124', '-1008'), entryOf('447700900123', '2000')));
    const sent = await sms.send({ to: [ANA, BEN, EVA], text: 'Hi' });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.reason, r.messageId]),
      [
        [ANA, true, undefined, 'id-447700900123'],
        [BEN, false, '-1008', undefined],
        [EVA, false, 'not-answered', undefined],
      ],
    );
  });

  test('[sms-t1593] none accepted: the shared class, SmsRejectedError when they differ, unknown when one is not told', async () => {
    const sms = await connected();
    const cases: [readonly unknown[], SmsErrorClass, string][] = [
      [[entryOf('447700900123', -1008), entryOf('447700900124', -1008)], SmsInvalidNumberError, ''],
      [[entryOf('447700900123', -1008), entryOf('447700900124', -1009)], SmsRejectedError, ''],
      [[entryOf('447700900123', -1008)], SmsProviderError, 'unknown'],
      [
        [entryOf('447700900123', -1000), entryOf('447700900124', -1008)],
        SmsProviderError,
        'unknown',
      ],
      [[{ dstno: '447700900123', code: 2000 }], SmsProviderError, 'unknown'],
      [[null, 'x'], SmsProviderError, 'unknown'],
    ];
    for (const [entries, cls, outcome] of cases) {
      api.next.push(sentOf(...entries));
      const e = await testTool.rejectionOf(sms.send({ to: [ANA, BEN], text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(entries)}: ${String(e)}`);
      if (outcome !== '') {
        testMatch.same(outcomesOf(e)[outcome], [ANA, BEN]);
      }
    }
  });
});

describe('errors', () => {
  test('[sms-t1594] the code first (also in a 200), then the status', async () => {
    const codes: [readonly number[], SmsErrorClass][] = [
      [[-1001, -1002, -1003, -1013], SmsAuthenticationError],
      [[-1004], SmsQuotaError],
      [[-1008], SmsInvalidNumberError],
      [[-1005, -1006, -1007, -1009, -1010, -1012, -1014, -1015], SmsRejectedError],
      [[-1000, -1099], SmsProviderError],
    ];
    const sms = await connected();
    const cases: readonly ErrorCase[] = [
      ...codes.flatMap(([list, cls]) =>
        list.flatMap((code) => [
          [errorOf(code), cls, String(code)] as const,
          [errorOf(String(code)), cls, String(code)] as const,
        ]),
      ),
      [errorOf(-1001, 'fake', 500), SmsAuthenticationError, '-1001'],
      [errorOf(2000), SmsProviderError, 'not-answered'],
      [{ status: 200, body: '<html></html>' }, SmsProviderError, 'not-answered'],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError, undefined],
      [{ status: 429 }, SmsQuotaError, undefined],
      [{ status: 504 }, SmsTimeoutError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1595] an error status whose answer names a message it took is unknown', async () => {
    const sms = await connected();
    api.next.push({
      status: 400,
      body: { code: -1008, results: [entryOf('447700900123'), entryOf('447700900124', -1008)] },
    });
    const e = await testTool.rejectionOf(sms.send({ to: [ANA, BEN], text: 'Hi' }));
    assert.ok(e instanceof SmsProviderError);
    testMatch.same(outcomesOf(e)['unknown'], [ANA, BEN]);
  });

  test('[sms-t1596] an outcome is told right: not reached is unsent, a 5xx or a timeout unknown; nothing is sent again; the credentials are in no error', async () => {
    const off = await connected({ baseUrl: await closedUrl() });
    const away = await testTool.rejectionOf(off.send({ to: ANA, text: 'Hi' }));
    assert.ok(away instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(away)['unsent'], [ANA]);
    const sms = SmsIsms.named('short')
      .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 200 })
      .attach();
    await sms.connect();
    const cases: [FakeAnswer, SmsErrorClass, string][] = [
      [{ status: 500 }, SmsProviderError, 'unknown'],
      [{ status: 503 }, SmsUnavailableError, 'unknown'],
      ['hang', SmsTimeoutError, 'unknown'],
      [errorOf(-1001), SmsAuthenticationError, 'unsent'],
      [errorOf(-1004), SmsQuotaError, 'unsent'],
      [errorOf(-1009), SmsRejectedError, 'refused'],
    ];
    for (const [answer, cls, outcome] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      const shown = inspect(e, { depth: 20, showHidden: true });
      assert.ok(e instanceof cls, shown);
      testMatch.same(outcomesOf(e)[outcome], [ANA]);
      assert.equal(shown.includes(KEYS.password) || shown.includes(KEYS.username), false);
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1597] ping reads the balance, also of a postpaid account; refused credentials fail it; none stop the connect', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.url, '/isms_balance_json.php');
    testMatch.same(bodyOf(request), { un: KEYS.username, pwd: KEYS.password });
    for (const status of [200, 400]) {
      api.next.push(errorOf(-1, 'INVALID ACCOUNT TYPE', status));
      await sms.ping();
    }
    for (const status of [200, 401]) {
      api.next.push(errorOf(-1001, 'fake', status));
      await assert.rejects(sms.ping(), SmsAuthenticationError);
    }
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
    for (const [name, wrong] of [
      ['no-user', { username: ' ' }],
      ['no-secret', { password: '' }],
    ] as const) {
      const none = SmsIsms.named(name)
        .configure({ ...KEYS, ...wrong })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.isms.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1598] the config, the address and the limit', () => {
    assert.equal(SMS_ISMS_CONFIG, 'leyyo.sms.isms.SmsIsmsConfig');
    assert.equal(typeof SmsIsmsConfig, 'function');
    assert.equal(SMS_ISMS_BASE_URL, 'https://www.isms.com.my');
    assert.equal(SMS_ISMS_MAX_RECIPIENTS, 50);
  });
});
