import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { inspect } from 'node:util';
import { BaseError, config, envSource, provider } from '@leyyo/core';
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
  SMS_SENDPULSE_BASE_URL,
  SMS_SENDPULSE_CONFIG,
  SmsSendpulse,
  type SmsSendpulseOptions,
} from '@leyyo/sms-sendpulse';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import {
  balanceOf,
  bodyOf,
  errorOf,
  KEYS,
  phoneOf,
  SEND_PATH,
  sentOf,
  TOKEN_PATH,
  tokenOf,
} from './sendpulse-api.ts';

/** The answers of some numbers, whatever the order the calls come in. */
const byNumber = new Map<string, Exclude<FakeAnswer, 'hang'>>();
/** The answers of the token endpoint to give next; a token after them. */
const tokens: Exclude<FakeAnswer, 'hang'>[] = [];

const api = useFakeApi(
  (request) =>
    request.method === 'GET'
      ? balanceOf()
      : (byNumber.get(phoneOf(request)) ?? sentOf(api.delivered)),
  (request) => (request.path === TOKEN_PATH ? (tokens.shift() ?? tokenOf()) : undefined),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
  tokens.length = 0;
  byNumber.clear();
});

const ANNA = '+447700900123';
const BEN = '+447700900456';
const CLEO = '+12025550142';

/** A SendPulse connection to the fake, open. */
async function connected(extra: Partial<SmsSendpulseOptions> = {}): Promise<SmsSendpulse> {
  attachFetch();
  const sms = SmsSendpulse.configure({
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
  test('[sms-t1324] one token for all, then one campaign per recipient, the token as Bearer; the id of each', async () => {
    const before = api.requests().length;
    const sms = await connected({ route: { GB: 'national', US: 'international' } });
    // No call at connect.
    assert.equal(api.requests().length, before);
    byNumber.set('447700900123', sentOf(1));
    byNumber.set('12025550142', sentOf(2));
    const text = 'Ваш велосипед чекає';
    const sent = await sms.send({
      to: [ANNA, CLEO],
      text,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    const [grant, ...others] = requests.filter((r) => r.path === TOKEN_PATH);
    assert.equal(others.length, 0);
    assert.equal(grant?.method, 'POST');
    testMatch.same(Object.fromEntries(new URLSearchParams(grant.text)), {
      grant_type: 'client_credentials',
      client_id: KEYS.clientId,
      client_secret: KEYS.clientSecret,
    });
    assert.equal(grant.headers.authorization, undefined);
    const sends = requests.filter((r) => r.path !== TOKEN_PATH);
    assert.equal(sends.length, 2);
    for (const send of sends) {
      assert.equal(send.method, 'POST');
      assert.equal(send.url, SEND_PATH);
      assert.equal(send.headers.authorization, 'Bearer velo-token');
      assert.equal(send.headers['correlation-id'], undefined);
      assert.equal(send.headers['baggage'], undefined);
      assert.ok(!send.text.includes(KEYS.clientSecret));
    }
    testMatch.same(bodyOf(sends.find((r) => phoneOf(r) === '447700900123')), {
      sender: 'Velo',
      phones: ['447700900123'],
      body: text,
      route: { GB: 'national', US: 'international' },
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId]),
      [
        [ANNA, true, '503423'],
        [CLEO, true, '503424'],
      ],
    );
  });

  test('[sms-t1325] refused before the call: no sender or a phone number, a template, a send time, a validity', async () => {
    const sms = await connected();
    const bare = SmsSendpulse.named('bare')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await bare.connect();
    const before = api.requests().length;
    const base = { to: ANNA, text: 'Hi' };
    const cases: [string, SmsSendpulse, Parameters<SmsSendpulse['send']>[0]][] = [
      ['from', bare, base],
      ['from', sms, { ...base, from: '+447700900789' }],
      ['template', sms, { to: ANNA, template: { id: 'rental-ready' } }],
      ['send-at', sms, { ...base, sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', sms, { ...base, validityMs: 60 * 60_000 }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    // A sender of digits is one SendPulse shows itself; no route is sent without one.
    await sms.send({ ...base, from: '111111' });
    testMatch.same(bodyOf(api.requests().at(-1)), {
      sender: '111111',
      phones: ['447700900123'],
      body: 'Hi',
    });
  });
});

describe('the answer', () => {
  test('[sms-t1326] a recipient among the exceptions is a refused result; all of them fail the send', async () => {
    const sms = await connected();
    byNumber.set('447700900456', sentOf(1, 0, 1));
    const sent = await sms.send({ to: [BEN, ANNA], text: 'Hi' });
    testMatch.same(sent.accepted, [ANNA]);
    testMatch.same(sent.refused, [BEN]);
    assert.equal(sent.results[0]?.reason, 'exception');
    const e = await testTool.rejectionOf(sms.send({ to: BEN, text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    testMatch.same(outcomesOf(e)['refused'], [BEN]);
  });

  test('[sms-t1327] an answer that does not say the message goes is no success; one in a list is read', async () => {
    const sms = await connected();
    const cases: [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string][] = [
      [{ body: { result: false } }, SmsProviderError, 'unknown'],
      [{ body: { campaign_id: 1 } }, SmsProviderError, 'unknown'],
      [{ body: { result: true } }, SmsProviderError, 'unknown'],
      [sentOf(1, 0, 0), SmsProviderError, 'unknown'],
      [{ body: { result: true, campaign_id: 1, counters: {} } }, SmsProviderError, 'unknown'],
      [{ body: '<html></html>' }, SmsProviderError, 'unknown'],
      [errorOf(9999, 200), SmsProviderError, 'unknown'],
      [errorOf(707, 200), SmsQuotaError, 'unsent'],
      [errorOf(1003, 200), SmsRejectedError, 'refused'],
    ];
    for (const [reply, cls, outcome] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ANNA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      testMatch.same(outcomesOf(e)[outcome], [ANNA], JSON.stringify(reply));
    }
    api.next.push({ body: [{ result: true, campaign_id: 7, error_code: 0 }] });
    assert.equal((await sms.send({ to: ANNA, text: 'Hi' })).messageId, '7');
  });
});

describe('errors', () => {
  test('[sms-t1328] the code of the answer first, then the status', async () => {
    const sms = await connected();
    const cases: [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string | undefined][] = [
      ...[8, 11, 701, 704, 721, 799, 800, 901, 1003].map(
        (code): [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string] => [
          errorOf(code),
          SmsRejectedError,
          String(code),
        ],
      ),
      ...[707, 708, 2020202020].map(
        (code): [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string] => [
          errorOf(code),
          SmsQuotaError,
          String(code),
        ],
      ),
      // A code that repeats the status; codes of other services.
      [errorOf(422, 422), SmsRejectedError, '422'],
      [errorOf(502, 502), SmsUnavailableError, '502'],
      [errorOf(213, 400), SmsRejectedError, '213'],
      [{ status: 401 }, SmsAuthenticationError, undefined],
      [{ status: 403, body: { message: 'fake' } }, SmsAuthenticationError, undefined],
      [{ status: 429 }, SmsQuotaError, undefined],
      [{ status: 400, body: 'Bad Request' }, SmsRejectedError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ANNA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1329] a 5xx and a timeout leave the recipient unknown and are sent once; a used up balance unsent', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    await sms.send({ to: ANNA, text: 'Hi' });
    const cases: [FakeAnswer, SmsErrorClass, string][] = [
      [{ status: 500 }, SmsProviderError, 'unknown'],
      [{ status: 503 }, SmsUnavailableError, 'unknown'],
      [{ status: 504 }, SmsTimeoutError, 'unknown'],
      ['hang', SmsTimeoutError, 'unknown'],
      [errorOf(707), SmsQuotaError, 'unsent'],
    ];
    for (const [answer, cls, outcome] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANNA, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${String(e)}`);
      testMatch.same(outcomesOf(e)[outcome], [ANNA], JSON.stringify(answer));
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1330] a token that does not come leaves every recipient unsent, and no error shows the secret', async () => {
    const sms = await connected();
    const cases: [Exclude<FakeAnswer, 'hang'>, SmsErrorClass][] = [
      [{ status: 401, body: { error: 'invalid_client' } }, SmsAuthenticationError],
      [{ status: 400, body: { error: 'invalid_request' } }, SmsAuthenticationError],
      [{ status: 429 }, SmsQuotaError],
      [{ status: 503 }, SmsUnavailableError],
      [{ status: 200, body: { token_type: 'Bearer' } }, SmsProviderError],
    ];
    const delivered = api.delivered;
    for (const [answer, cls] of cases) {
      tokens.push(answer, answer);
      const e = await testTool.rejectionOf(sms.send({ to: [ANNA, BEN], text: 'Hi' }));
      tokens.length = 0;
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${String(e)}`);
      testMatch.same(outcomesOf(e)['unsent'], [ANNA, BEN], JSON.stringify(answer));
      const shown = inspect(e, { depth: 10, showHidden: true });
      assert.ok(!shown.includes(KEYS.clientSecret), JSON.stringify(answer));
    }
    assert.equal(api.delivered, delivered);
  });

  test('[sms-t1331] a token SendPulse refused is not sent again: that send fails unsent, the next one takes a new token', async () => {
    const sms = await connected();
    tokens.push(tokenOf('velo-old'), tokenOf('velo-new'));
    api.next.push({ status: 401 });
    const before = api.requests().length;
    const e = await testTool.rejectionOf(sms.send({ to: ANNA, text: 'Hi' }));
    assert.ok(e instanceof SmsAuthenticationError);
    testMatch.same(outcomesOf(e)['unsent'], [ANNA]);
    assert.ok(!inspect(e, { depth: 10, showHidden: true }).includes('velo-old'));
    await sms.send({ to: ANNA, text: 'Hi' });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => [r.path, r.headers.authorization ?? null]),
      [
        [TOKEN_PATH, null],
        [SEND_PATH, 'Bearer velo-old'],
        [TOKEN_PATH, null],
        [SEND_PATH, 'Bearer velo-new'],
      ],
    );
  });

  test('[sms-t1332] ping reads the balance; refused credentials fail it; none stop the connect', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [, request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.url, '/user/balance/detail');
    api.next.push({ status: 401 });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ body: { result: false } });
    await assert.rejects(sms.ping(), SmsProviderError);
    for (const [name, keys] of [
      ['no-id', { ...KEYS, clientId: ' ' }],
      ['no-secret', { ...KEYS, clientSecret: '' }],
    ] as const) {
      const none = SmsSendpulse.named(name).configure(keys).attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.sendpulse.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1333] the config reads SMS_SENDPULSE_*, the routes as a list; the address; no delivery reports', async () => {
    assert.equal(SMS_SENDPULSE_CONFIG, 'leyyo.sms.sendpulse.SmsSendpulseConfig');
    assert.equal(SMS_SENDPULSE_BASE_URL, 'https://api.sendpulse.com');
    vi.stubEnv('SMS_SENDPULSE_CLIENT_ID', 'velo');
    vi.stubEnv('SMS_SENDPULSE_CLIENT_SECRET', 'secret');
    vi.stubEnv('SMS_SENDPULSE_FROM', 'Velo');
    vi.stubEnv('SMS_SENDPULSE_ROUTE', 'UA=national;BY=international');
    const sms = SmsSendpulse.configure(SMS_SENDPULSE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(sms.$leyyo.options(), {
      clientId: 'velo',
      from: 'Velo',
      route: { UA: 'national', BY: 'international' },
    });
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: '{}' })),
      'leyyo.sms.report.unsupported',
    );
  });
});
