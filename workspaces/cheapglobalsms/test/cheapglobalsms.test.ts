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
  SMS_CHEAPGLOBALSMS_BASE_URL,
  SMS_CHEAPGLOBALSMS_CONFIG,
  SmsCheapglobalsms,
  SmsCheapglobalsmsConfig,
  type SmsCheapglobalsmsOptions,
} from '@leyyo/sms-cheapglobalsms';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import {
  answerOf,
  BATCH_ID,
  closedUrl,
  errorOf,
  fieldsOf,
  KEYS,
  sentOf,
} from './cheapglobalsms-api.ts';

const api = useFakeApi(answerOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

// Numbers of Ofcom's range for drama: they reach nobody.
const ANA = '+447700900123';
const BEN = '+447700900124';

/** A CheapGlobalSMS connection to the fake, open. */
async function connected(
  extra: Partial<SmsCheapglobalsmsOptions> = {},
): Promise<SmsCheapglobalsms> {
  attachFetch();
  const sms = SmsCheapglobalsms.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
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
  test('[sms-t1566] a message is a form POST, the credentials only in its body', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ANA,
      text: 'Your bike & helmet are ready',
      from: 'VELO',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const [request, ...rest] = api.requests().slice(before);
    assert.equal(rest.length, 0);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/api_v1/');
    assert.match(request.headers['content-type'] ?? '', /^application\/x-www-form-urlencoded/);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    testMatch.same(fieldsOf(request), {
      sub_account: KEYS.subAccount,
      sub_account_pass: KEYS.password,
      action: 'send_sms',
      message: 'Your bike & helmet are ready',
      unicode: '0',
      sender_id: 'VELO',
      recipients: '447700900123',
    });
    assert.equal(sent.messageId, BATCH_ID);
    testMatch.same(sent.accepted, [ANA]);
  });

  test('[sms-t1567] the unicode flag follows the encoding; the route and a phone sender without its plus', async () => {
    const sms = await connected({ route: 'priority' });
    const before = api.requests().length;
    await sms.send({ to: ANA, text: 'Bisikletin hazır ş', from: '+12025550123' });
    await sms.send({ to: ANA, text: 'Hi' });
    const [first, second] = api.requests().slice(before).map(fieldsOf);
    testMatch.same(
      [first?.['unicode'], first?.['route'], first?.['sender_id']],
      ['1', '1', '12025550123'],
    );
    testMatch.same([second?.['unicode'], second?.['sender_id']], ['0', undefined]);
  });

  test('[sms-t1568] a send time is rounded up to the minute and written on the clock of UTC+1', async () => {
    const sms = await connected();
    const before = api.requests().length;
    // The next day changes on that clock.
    const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const next = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
    for (const [time, wall] of [
      ['10:15:00.000', `${day} 11:15`],
      ['10:15:00.001', `${day} 11:16`],
      ['23:30:00.000', `${next} 00:30`],
    ] as const) {
      await sms.send({ to: ANA, text: 'Hi', sendAt: new Date(`${day}T${time}Z`) });
      const fields = fieldsOf(api.requests().at(-1));
      assert.equal(fields['send_at'], wall);
      assert.equal(fields['timezone_offset'], '+1');
    }
    assert.equal(api.requests().length, before + 3);
  });

  test('[sms-t1569] every recipient gets a call of its own, with an id of its own in the callback address', async () => {
    const sms = await connected({ callbackUrl: 'https://velo.example/sms?secret=k' });
    const before = api.requests().length;
    const sent = await sms.send({ to: [ANA, BEN], text: 'Hi' });
    // The calls run side by side, so they are found by number.
    const calls = new Map(
      api
        .requests()
        .slice(before)
        .map(fieldsOf)
        .map((i) => [`+${i['recipients'] ?? ''}`, i['callback_url']]),
    );
    assert.equal(calls.size, 2);
    assert.equal(new Set(sent.results.map((r) => r.messageId)).size, 2);
    for (const { to, messageId = '' } of sent.results) {
      assert.match(messageId, /^[0-9a-f]{32}$/);
      assert.equal(calls.get(to), `https://velo.example/sms?secret=k&id=${messageId}`);
    }
  });

  test('[sms-t1570] refused before the call: a template, a validity, a sender too short or too long', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const to = ANA;
    const text = 'Hi';
    const cases: [string, Parameters<SmsCheapglobalsms['send']>[0]][] = [
      ['template', { to, template: { id: 'rental-ready' } }],
      ['validity', { to, text, validityMs: 60 * 60_000 }],
      ['from', { to, text, from: 'VE' }],
      ['from', { to, text, from: '+123456789012345' }],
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
  test('[sms-t1571] the parts come from pages; a missing summary counts for a total of 1', async () => {
    const sms = await connected();
    api.next.push(sentOf(['447700900123'], '3'));
    assert.equal((await sms.send({ to: ANA, text: 'Hi' })).results[0]?.segments, 3);
    api.next.push({ status: 200, body: JSON.stringify({ batch_id: BATCH_ID, total: 1 }) });
    const sent = await sms.send({ to: ANA, text: 'Hi' });
    testMatch.same([sent.messageId, sent.results[0]?.segments], [BATCH_ID, 1]);
  });

  test('[sms-t1572] a number that was not read is refused and the others go on', async () => {
    const sms = await connected();
    // Which of the two calls gets the answer is not said: they run side by side.
    api.next.push(sentOf([]));
    const sent = await sms.send({ to: [ANA, BEN], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    const [refused, ...rest] = sent.results.filter((r) => !r.isAccepted);
    assert.equal(rest.length, 0);
    assert.equal(refused?.reason, 'not-parsed');
  });

  test('[sms-t1573] an answer that does not name the number leaves it unknown', async () => {
    const sms = await connected();
    for (const answer of [
      sentOf(['447700900199']),
      { status: 200, body: { batch_id: BATCH_ID, total: '2' } },
      { status: 200, body: { total: '1', summary: { '447700900123': { pages: 1 } } } },
      { status: 200, body: '<html></html>' },
      { status: 200 },
    ]) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(answer));
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], [ANA]);
    }
  });

  test('[sms-t1574] an error that is not about the number stops the send: the rest is unsent', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const to = Array.from({ length: 40 }, (_, i) => `+4477009001${String(i).padStart(2, '0')}`);
    api.next.push(...to.map(() => errorOf('12')));
    const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
    assert.ok(e instanceof SmsQuotaError);
    testMatch.same(outcomesOf(e)['unsent'], to);
    // Only the calls that were on their way.
    assert.ok(api.requests().length - before < to.length);
  });
});

describe('errors', () => {
  test('[sms-t1575] the code first (also in a 200), then the status', async () => {
    const codes: [readonly string[], SmsErrorClass][] = [
      [['1', '2', '4', '5'], SmsAuthenticationError],
      [['12'], SmsQuotaError],
      [['3', '6', '7', '8', '9'], SmsRejectedError],
      [['10', '11', '99'], SmsProviderError],
    ];
    const sms = await connected();
    const cases: readonly ErrorCase[] = [
      ...codes.flatMap(([list, cls]) =>
        list.flatMap((code) => [
          [errorOf(code), cls, code] as const,
          [errorOf(Number(code)), cls, code] as const,
        ]),
      ),
      [errorOf('4', 'fake', 500), SmsAuthenticationError, '4'],
      // The example of the docs: no credit under the code 1.
      [errorOf('1', 'insufficient credit'), SmsQuotaError, '1'],
      [{ status: 200, body: { error: 'fake' } }, SmsProviderError, 'not-answered'],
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
    api.next.push(sentOf([]));
    await assert.rejects(sms.send({ to: ANA, text: 'Hi' }), SmsInvalidNumberError);
  });

  test('[sms-t1576] an outcome is told right: not reached is unsent, a 5xx or a timeout unknown; nothing is sent again; the credentials are in no error', async () => {
    const off = await connected({ baseUrl: await closedUrl() });
    const away = await testTool.rejectionOf(off.send({ to: ANA, text: 'Hi' }));
    assert.ok(away instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(away)['unsent'], [ANA]);
    const sms = SmsCheapglobalsms.named('short')
      .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 200 })
      .attach();
    await sms.connect();
    const cases: [FakeAnswer, SmsErrorClass, string][] = [
      [{ status: 500 }, SmsProviderError, 'unknown'],
      [{ status: 503 }, SmsUnavailableError, 'unknown'],
      ['hang', SmsTimeoutError, 'unknown'],
      [errorOf('4'), SmsAuthenticationError, 'unsent'],
      [errorOf('12'), SmsQuotaError, 'unsent'],
      [errorOf('8'), SmsRejectedError, 'refused'],
    ];
    for (const [answer, cls, outcome] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      const shown = inspect(e, { depth: 20, showHidden: true });
      assert.ok(e instanceof cls, shown);
      testMatch.same(outcomesOf(e)[outcome], [ANA]);
      assert.equal(shown.includes(KEYS.password) || shown.includes(KEYS.subAccount), false);
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1577] ping reads the balance; refused credentials fail it; none stop the connect', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    testMatch.same(fieldsOf(api.requests()[before]), {
      sub_account: KEYS.subAccount,
      sub_account_pass: KEYS.password,
      action: 'account_info',
    });
    api.next.push(errorOf('4'));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
    for (const [name, wrong] of [
      ['no-user', { subAccount: ' ' }],
      ['no-secret', { password: '' }],
    ] as const) {
      const none = SmsCheapglobalsms.named(name)
        .configure({ ...KEYS, ...wrong })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.cheapglobalsms.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1578] the config and the address', () => {
    assert.equal(SMS_CHEAPGLOBALSMS_CONFIG, 'leyyo.sms.cheapglobalsms.SmsCheapglobalsmsConfig');
    assert.equal(typeof SmsCheapglobalsmsConfig, 'function');
    assert.equal(SMS_CHEAPGLOBALSMS_BASE_URL, 'https://cheapglobalsms.com');
  });
});
