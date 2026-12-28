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
  SMS_ALTIRIA_BASE_URL,
  SMS_ALTIRIA_CONFIG,
  SmsAltiria,
  SmsAltiriaConfig,
  type SmsAltiriaOptions,
} from '@leyyo/sms-altiria';
import { attachFetch, useFakeApi } from './fake-api.ts';
import {
  accountOf,
  bodyOf,
  errorOf,
  KEYS,
  refusedOf,
  resultsOf,
  sentOf,
  takenOf,
  USER,
} from './altiria-api.ts';

const api = useFakeApi((request) =>
  request.path === '/api/rest/account' ? accountOf() : sentOf(request),
);

/** The `Authorization` of the tests' user. */
const BASIC = `Basic ${Buffer.from(`${USER.username}:${USER.apiPassword}`).toString('base64')}`;

/** Two recipients, in the form of the message and in Altiria's. */
const TWO = ['+12025550142', '+447700900123'];

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An Altiria connection to the fake, open. */
async function connected(extra: Partial<SmsAltiriaOptions> = {}): Promise<SmsAltiria> {
  attachFetch();
  const sms = SmsAltiria.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** A time of Altiria (`YYYYMMDDHHMMSS`, UTC) in milliseconds. */
function timeOf(stamp: unknown): number {
  const [, y, mo, d, h, mi, s] =
    /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(String(stamp)) ?? [];
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
}

describe('the request', () => {
  test('[sms-t1242] one request to every recipient with the API key; an id and the parts each', async () => {
    const before = api.requests().length;
    const sms = await connected({
      callbackUrl: 'https://hooks.velo.example/sms/altiria?secret=k',
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [...TWO, '+12025550142'],
      text: 'Your bike waits at the branch.',
      sendAt: new Date('2099-04-12T10:00:00.001+02:00'),
      validityMs: 90 * 60_000,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/api/rest/sms');
    assert.equal(request.headers['x-api-key'], KEYS.apiKey);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    testMatch.same(bodyOf(request), {
      to: ['12025550142', '447700900123'],
      from: 'Velo',
      message: 'Your bike waits at the branch.',
      encoding: 'gsm',
      parts: 1,
      // UTC, rounded up to the second; the validity counts from the time to send at.
      scheduleDate: '20990412080001',
      expirationDate: '20990412093001',
      notificationUrl: 'https://hooks.velo.example/sms/altiria?secret=k&id=%i&phone=%P&status=%s',
    });
    assert.equal(sent.messageId, '100001');
    testMatch.same(sent.results, [
      { to: '+12025550142', isAccepted: true, messageId: 'id-12025550142', segments: 1 },
      { to: '+447700900123', isAccepted: true, messageId: 'id-447700900123', segments: 1 },
    ]);
  });

  test('[sms-t1243] Basic with a username; the encoding and the parts follow the text; a validity counts from now', async () => {
    const sms = await connected({
      ...USER,
      apiKey: undefined,
      callbackUrl: 'https://hooks.velo.example/sms',
    });
    const before = api.requests().length;
    const started = Date.now();
    await sms.send({ to: '+12025550142', text: 'a'.repeat(161), validityMs: 60_000 });
    await sms.send({ to: '+12025550142', text: 'ş'.repeat(71), from: '+12025550100' });
    const [long, unicode] = api.requests().slice(before);
    assert.equal(long?.headers.authorization, BASIC);
    assert.equal(long.headers['x-api-key'], undefined);
    const body = bodyOf(long);
    assert.equal(body['encoding'], 'gsm');
    assert.equal(body['parts'], 2);
    assert.equal(body['scheduleDate'], undefined);
    assert.equal(
      body['notificationUrl'],
      'https://hooks.velo.example/sms?id=%i&phone=%P&status=%s',
    );
    const expires = timeOf(body['expirationDate']);
    assert.ok(expires >= started + 60_000 && expires <= Date.now() + 61_000);
    const second = bodyOf(unicode);
    assert.equal(second['encoding'], 'utf-16');
    assert.equal(second['parts'], 2);
    assert.equal(second['from'], '12025550100');
    assert.equal(second['expirationDate'], undefined);
  });

  test('[sms-t1244] refused before the call: a template, no sender, more than 15 parts', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const cases: [string, Parameters<SmsAltiria['send']>[0]][] = [
      ['template', { to: '+12025550142', from: 'Velo', template: { id: 'rental-ready' } }],
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['text', { to: '+12025550142', from: 'Velo', text: 'a'.repeat(15 * 153 + 1) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ to: '+12025550142', from: 'Velo', text: 'a'.repeat(15 * 153) });
    assert.equal(bodyOf(api.requests()[before])['parts'], 15);
  });
});

describe('the answer', () => {
  test('[sms-t1245] results are matched by number, not by position; a refused one has its code', async () => {
    const sms = await connected();
    api.next.push(resultsOf([refusedOf('447700900123', 102), takenOf('12025550142', 'id-a', 3)]));
    const sent = await sms.send({ to: TWO, text: 'Hi' });
    testMatch.same(sent.results, [
      { to: '+12025550142', isAccepted: true, messageId: 'id-a', segments: 3 },
      { to: '+447700900123', isAccepted: false, reason: '102' },
    ]);
    testMatch.same(sent.refused, ['+447700900123']);
  });

  test('[sms-t1246] a recipient without a result is no success; of two results the accepted one counts', async () => {
    const sms = await connected();
    api.next.push(
      resultsOf([
        takenOf('+12025550142', 'id-a'),
        refusedOf('12025550142'),
        takenOf('12025550199', 'id-x'),
      ]),
    );
    const sent = await sms.send({ to: TWO, text: 'Hi' });
    testMatch.same(sent.results, [
      { to: '+12025550142', isAccepted: true, messageId: 'id-a', segments: 1 },
      { to: '+447700900123', isAccepted: false, reason: 'not-answered' },
    ]);
  });

  test('[sms-t1247] no recipient taken: the class of the code; unknown when one has no result', async () => {
    const sms = await connected();
    const cases: [Record<string, unknown>[], SmsErrorClass, string][] = [
      [[refusedOf('12025550142'), refusedOf('447700900123')], SmsInvalidNumberError, 'refused'],
      [[refusedOf('12025550142', 111), refusedOf('447700900123', 111)], SmsQuotaError, 'unsent'],
      [
        [refusedOf('12025550142', 999), refusedOf('447700900123', 999)],
        SmsRejectedError,
        'refused',
      ],
      [[refusedOf('12025550142')], SmsProviderError, 'unknown'],
      [[takenOf('12025550199')], SmsProviderError, 'unknown'],
      [[], SmsProviderError, 'unknown'],
    ];
    for (const [result, cls, state] of cases) {
      api.next.push(resultsOf(result));
      const e = await testTool.rejectionOf(sms.send({ to: TWO, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(result)}: ${String(e)}`);
      const counts = e.params['recipients'] as Record<string, number>;
      // `SmsInvalidNumberError` of a whole call is counted as unsent by the base.
      const expected = cls === SmsInvalidNumberError ? 'unsent' : state;
      assert.equal(counts[expected], 2, JSON.stringify(counts));
    }
  });
});

describe('errors', () => {
  test('[sms-t1248] the codes of Altiria first (also in a 2xx), then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(102), SmsInvalidNumberError],
      [errorOf(103, 401), SmsAuthenticationError],
      [errorOf(112, 401), SmsAuthenticationError],
      [errorOf(105), SmsRejectedError],
      [errorOf(115), SmsRejectedError],
      [errorOf(422, 422), SmsRejectedError],
      [errorOf(111, 402), SmsQuotaError],
      [errorOf(101, 500), SmsProviderError],
      [errorOf(111, 200), SmsQuotaError],
      // A code the docs do not list: never a success.
      [errorOf(4242, 200), SmsProviderError],
      [errorOf(4242), SmsRejectedError],
      [{ status: 401, body: 'Unauthorized' }, SmsAuthenticationError],
      [{ status: 402, body: 'Payment Required' }, SmsQuotaError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError],
      [{ status: 202, body: 'OK' }, SmsProviderError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
    }
    for (const status of [200, 400]) {
      api.next.push(errorOf(105, status));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof SmsRejectedError);
      assert.equal(e.params['reason'], '105');
    }
  });

  test('[sms-t1249] a timeout and a 5xx leave the recipients unknown; nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 300 });
    for (const answer of ['hang', errorOf(101, 500), { status: 502, body: 'Bad' }] as const) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: TWO, text: 'Hi' }));
      assert.ok(e instanceof BaseError);
      assert.deepEqual(e.params['recipients'], { accepted: 0, refused: 0, unknown: 2, unsent: 0 });
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1250] the credentials are in no error; a server nothing listens on is unavailable', async () => {
    attachFetch();
    const users = [KEYS, { ...USER, from: 'Velo' }];
    for (const [i, keys] of users.entries()) {
      for (const baseUrl of [api.url(), 'http://127.0.0.1:9']) {
        smses.$testReset();
        const sms = SmsAltiria.named(`c${String(i)}`)
          .configure({ ...keys, baseUrl })
          .attach();
        await sms.connect();
        api.next.length = 0;
        api.next.push(errorOf(103, 401));
        const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
        const cls = baseUrl === api.url() ? SmsAuthenticationError : SmsUnavailableError;
        assert.ok(e instanceof cls, String(e));
        const shown = inspect(e, { depth: 12, showHidden: true });
        for (const secret of [KEYS.apiKey, USER.apiPassword, BASIC.slice('Basic '.length)]) {
          assert.ok(!shown.includes(secret));
        }
      }
    }
  });

  test('[sms-t1251] a wrong setup stops the connect: no credentials, two of them, a % in the callback', async () => {
    attachFetch();
    const cases: [Partial<SmsAltiriaOptions>, string][] = [
      [{}, 'missing-credentials'],
      [{ apiKey: ' ' }, 'missing-credentials'],
      [{ username: 'velo' }, 'missing-credentials'],
      [{ apiKey: KEYS.apiKey, ...USER }, 'two-credentials'],
      [
        { apiKey: KEYS.apiKey, callbackUrl: 'https://hooks.velo.example/sms?secret=%C3%A7' },
        'callback-escape',
      ],
    ];
    for (const [i, [options, code]] of cases.entries()) {
      const sms = SmsAltiria.named(`c${String(i)}`)
        .configure({ ...options, baseUrl: api.url() })
        .attach();
      const e = await testTool.rejectionOf(sms.connect());
      assert.ok(!inspect(e, { depth: 12 }).includes('%C3%A7'));
      assert.equal(await testTool.rejectionCodeOf(sms.connect()), `leyyo.sms.altiria.${code}`);
    }
  });

  test('[sms-t1252] ping reads the account with the credentials; a refused key fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/api/rest/account');
    assert.equal(request.headers['x-api-key'], KEYS.apiKey);
    for (const status of [401, 200]) {
      api.next.push(errorOf(103, status));
      await assert.rejects(sms.ping(), SmsAuthenticationError);
    }
    api.next.push({ status: 200, body: 'OK' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });
});

describe('package', () => {
  test('[sms-t1258] the config and the address', () => {
    assert.equal(SMS_ALTIRIA_CONFIG, 'leyyo.sms.altiria.SmsAltiriaConfig');
    assert.equal(typeof SmsAltiriaConfig, 'function');
    assert.equal(SMS_ALTIRIA_BASE_URL, 'https://api.altiria.com');
  });
});
