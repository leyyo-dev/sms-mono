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
  SMS_SENDHUB_BASE_URL,
  SMS_SENDHUB_CONFIG,
  SMS_SENDHUB_MAX_TEXT_LENGTH,
  SmsSendhub,
  SmsSendhubConfig,
  type SmsSendhubOptions,
} from '@leyyo/sms-sendhub';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, bodyOf, closedUrl, errorOf, KEYS, sentOf } from './sendhub-api.ts';

const api = useFakeApi(answerOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

// Numbers of the 555-01xx range for fiction: they reach nobody.
const ANA = '+12025550123';
const BEN = '+12025550124';

/** A SendHub connection to the fake, open. */
async function connected(extra: Partial<SmsSendhubOptions> = {}): Promise<SmsSendhub> {
  attachFetch();
  const sms = SmsSendhub.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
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
  test('[sms-t1610] a message is one JSON POST with Basic, to a phone number', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ANA,
      text: 'Your bike is ready 🚲',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const [request, ...rest] = api.requests().slice(before);
    assert.equal(rest.length, 0);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/v1/messages');
    assert.match(request.headers['content-type'] ?? '', /^application\/json/);
    const basic = Buffer.from(`${KEYS.username}:${KEYS.apiKey}`).toString('base64');
    assert.equal(request.headers.authorization, `Basic ${basic}`);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    testMatch.same(bodyOf(request), { contacts: [ANA], text: 'Your bike is ready 🚲' });
    assert.equal(sent.messageId, `id-${ANA}`);
    testMatch.same(sent.accepted, [ANA]);
  });

  test('[sms-t1611] every recipient gets a call and a message id of its own', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const sent = await sms.send({ to: [ANA, BEN], text: 'Hi' });
    // The calls run side by side, so their order is not said.
    const calls = api
      .requests()
      .slice(before)
      .map((r) => JSON.stringify(bodyOf(r)['contacts']));
    testMatch.same(calls.sort(), [JSON.stringify([ANA]), JSON.stringify([BEN])]);
    testMatch.same(
      sent.results.map((r) => r.messageId),
      [`id-${ANA}`, `id-${BEN}`],
    );
  });

  test('[sms-t1612] a send time is UTC, rounded up to the second', async () => {
    const sms = await connected();
    const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    for (const [time, wire] of [
      ['10:15:40.000', '10:15:40'],
      ['10:15:40.001', '10:15:41'],
    ] as const) {
      await sms.send({ to: ANA, text: 'Hi', sendAt: new Date(`${day}T${time}Z`) });
      assert.equal(bodyOf(api.requests().at(-1))['scheduled_at'], `${day}T${wire}+0000`);
    }
  });

  test('[sms-t1613] refused before the call: a sender, a template, a number outside +1, a long text, a validity', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const to = ANA;
    const text = 'Hi';
    const cases: [string, Parameters<SmsSendhub['send']>[0]][] = [
      ['from', { to, text, from: 'VELO' }],
      ['template', { to, template: { id: 'rental-ready' } }],
      ['to', { to: [ANA, '+447700900123'], text }],
      ['to', { to: '+1202555012', text }],
      ['text', { to, text: 'a'.repeat(SMS_SENDHUB_MAX_TEXT_LENGTH + 1) }],
      ['validity', { to, text, validityMs: 60 * 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ to, text: 'a'.repeat(SMS_SENDHUB_MAX_TEXT_LENGTH) });
  });
});

describe('the answer', () => {
  test('[sms-t1614] a contact that opted out is still taken: SendHub gave the message an id', async () => {
    const sms = await connected();
    api.next.push(sentOf(ANA, 7, true));
    assert.equal((await sms.send({ to: ANA, text: 'Hi' })).messageId, '7');
  });

  test('[sms-t1615] an answer without an id, or for another number, leaves the recipient unknown', async () => {
    const sms = await connected();
    for (const answer of [
      sentOf(BEN),
      sentOf(ANA, null),
      { status: 201, body: { message_id: 'x' } },
      { status: 200, body: '<html></html>' },
      { status: 201 },
    ]) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(answer));
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], [ANA]);
    }
  });

  test('[sms-t1616] a refused recipient lets the others go on', async () => {
    const sms = await connected();
    api.next.push(errorOf(400));
    const sent = await sms.send({ to: [ANA, BEN], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.results.filter((r) => !r.isAccepted).length, 1);
  });

  test('[sms-t1622] the limit of the plan stops the send: the rest is unsent', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const to = Array.from({ length: 40 }, (_, i) => `+120255501${String(i).padStart(2, '0')}`);
    api.next.push(...to.map(() => errorOf(420)));
    const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
    assert.ok(e instanceof SmsQuotaError);
    testMatch.same(outcomesOf(e)['unsent'], to);
    // Only the calls that were on their way.
    assert.ok(api.requests().length - before < to.length);
  });
});

describe('errors', () => {
  test('[sms-t1617] the status of the body first (also in a 200), then the one of HTTP', async () => {
    const sms = await connected();
    const cases: readonly ErrorCase[] = [
      [errorOf(400), SmsRejectedError, undefined],
      [errorOf(401), SmsAuthenticationError, undefined],
      [errorOf(420), SmsQuotaError, '420'],
      [{ status: 420, body: 'x' }, SmsQuotaError, '420'],
      [errorOf(429), SmsQuotaError, undefined],
      [errorOf(401, 200), SmsAuthenticationError, '401'],
      [errorOf(420, 200), SmsQuotaError, '420'],
      [errorOf(401, 400), SmsAuthenticationError, undefined],
      [{ status: 200, body: { error: 'fake' } }, SmsProviderError, 'not-answered'],
      [{ status: 504 }, SmsTimeoutError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1618] an outcome is told right: not reached is unsent, a 5xx or a timeout unknown; nothing is sent again; the credentials are in no error', async () => {
    const off = await connected({ baseUrl: await closedUrl() });
    const away = await testTool.rejectionOf(off.send({ to: ANA, text: 'Hi' }));
    assert.ok(away instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(away)['unsent'], [ANA]);
    const sms = SmsSendhub.named('short')
      .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 200 })
      .attach();
    await sms.connect();
    const cases: [FakeAnswer, SmsErrorClass, string][] = [
      [{ status: 500 }, SmsProviderError, 'unknown'],
      [{ status: 503 }, SmsUnavailableError, 'unknown'],
      ['hang', SmsTimeoutError, 'unknown'],
      [errorOf(401), SmsAuthenticationError, 'unsent'],
      [errorOf(420), SmsQuotaError, 'unsent'],
      [errorOf(400), SmsRejectedError, 'refused'],
    ];
    for (const [answer, cls, outcome] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text: 'Hi' }));
      const shown = inspect(e, { depth: 20, showHidden: true });
      assert.ok(e instanceof cls, shown);
      testMatch.same(outcomesOf(e)[outcome], [ANA]);
      assert.equal(shown.includes(KEYS.apiKey) || shown.includes(KEYS.username), false);
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1619] ping makes no call; no credentials stop the connect', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    assert.equal(api.requests().length, before);
    for (const [name, wrong] of [
      ['no-user', { username: ' ' }],
      ['no-secret', { apiKey: '' }],
    ] as const) {
      const none = SmsSendhub.named(name)
        .configure({ ...KEYS, ...wrong })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.sendhub.missing-credentials',
      );
    }
  });

  test('[sms-t1620] SendHub documents no delivery reports, so report is not supported', async () => {
    const sms = SmsSendhub.configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ url: '/sms/sendhub', headers: {}, body: '' })),
      'leyyo.sms.report.unsupported',
    );
  });
});

describe('package', () => {
  test('[sms-t1621] the config, the address and the limit', () => {
    assert.equal(SMS_SENDHUB_CONFIG, 'leyyo.sms.sendhub.SmsSendhubConfig');
    assert.equal(typeof SmsSendhubConfig, 'function');
    assert.equal(SMS_SENDHUB_BASE_URL, 'https://api.sendhub.com');
    assert.equal(SMS_SENDHUB_MAX_TEXT_LENGTH, 1600);
  });
});
