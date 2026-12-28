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
  type SmsMessage,
} from '@leyyo/sms';
import {
  SMS_JUSIBE_BASE_URL,
  SMS_JUSIBE_CONFIG,
  SmsJusibe,
  SmsJusibeConfig,
  type SmsJusibeOptions,
} from '@leyyo/sms-jusibe';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, formOf, KEYS, sentOf } from './jusibe-api.ts';

/** The answers of single recipients, by the number the request carries. */
const byNumber = new Map<string, TestHttpReply>();

const api = useFakeApi((r) => byNumber.get(formOf(r)['to'] ?? '') ?? sentOf(r));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
});

// Obviously made-up Nigerian numbers: 0800 000 00xx.
const ADA = '+2348000000001';
const OBI = '+2348000000002';
const text = 'Your bike waits at the branch.';

/** The `Authorization` header of the account of the tests. */
const BASIC = `Basic ${Buffer.from(`${KEYS.publicKey}:${KEYS.accessToken}`).toString('base64')}`;

/** A Jusibe connection to the fake, open. */
async function connected(extra: Partial<SmsJusibeOptions> = {}): Promise<SmsJusibe> {
  attachFetch();
  const sms = SmsJusibe.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

describe('the request', () => {
  test('[sms-t1500] one form per recipient with Basic, the number from its 0; an id and the credits per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    byNumber.set('08000000002', {
      status: 200,
      body: { status: 'Sent', message_id: 'xeqd6rrd26', sms_credits_used: 2 },
    });
    const sent = await sms.send({ to: [ADA, OBI], text, reference: 'R-1001', tags: ['rental'] });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, '/send_sms');
      assert.equal(request.headers.authorization, BASIC);
      assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
    }
    const own = requests.map(formOf).find((f) => f['to'] === '08000000001');
    testMatch.same(own, { to: '08000000001', from: 'Velo', message: text });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId, r.segments]),
      [
        [ADA, true, 'xeqd6r0001', 1],
        [OBI, true, 'xeqd6rrd26', 2],
      ],
    );
  });

  test('[sms-t1501] a text with other characters goes as it is, and the paths stay below the path of the address', async () => {
    const sms = await connected({ baseUrl: `${api.url()}/smsapi` });
    const before = api.requests().length;
    await sms.send({ to: ADA, text: 'Ẹ káàbọ̀ & 50% + 🚲', from: 'Velo Rent' });
    const [request] = api.requests().slice(before);
    assert.equal(request?.url, '/smsapi/send_sms');
    testMatch.same(formOf(request), {
      to: '08000000001',
      from: 'Velo Rent',
      message: 'Ẹ káàbọ̀ & 50% + 🚲',
    });
  });

  test('[sms-t1502] refused before the call: a foreign number, no or a numeric sender, a template, a send time, a validity', async () => {
    const sms = await connected();
    const bare = SmsJusibe.named('bare')
      .configure({ ...KEYS, from: undefined, baseUrl: api.url() })
      .attach();
    await bare.connect();
    const before = api.requests().length;
    const cases: [string, SmsJusibe, SmsMessage][] = [
      // One foreign number refuses the whole message: nobody gets it.
      ['to', sms, { to: [ADA, '+12025550142'], text }],
      ['to', sms, { to: '+23480000000', text }],
      ['from', bare, { to: ADA, text }],
      ['from', sms, { to: ADA, text, from: OBI }],
      ['from', sms, { to: ADA, text, from: '8584' }],
      ['template', sms, { to: ADA, template: { id: 'rental-ready' } }],
      ['send-at', sms, { to: ADA, text, sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', sms, { to: ADA, text, validityMs: 3_600_000 }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('the answer', () => {
  test('[sms-t1503] a number Jusibe refuses is a refused result; the others go', async () => {
    const sms = await connected();
    byNumber.set('08000000002', errorOf(400));
    const sent = await sms.send({ to: [ADA, OBI], text });
    testMatch.same(sent.accepted, [ADA]);
    testMatch.same(sent.refused, [OBI]);
    assert.equal(sent.results[1]?.reason, 'SmsRejectedError');
  });

  test('[sms-t1504] a 200 that is not the documented one is an error and leaves the recipient unknown', async () => {
    const sms = await connected();
    const bodies: (string | object)[] = [
      { status: 'Sent' },
      { status: 'Sent', message_id: '' },
      { status: 'Failed', message_id: 'xeqd6rrd26' },
      { message_id: 'xeqd6rrd26' },
      { error: 'Something (fake)' },
      '<html></html>',
      '',
    ];
    for (const body of bodies) {
      api.next.push({ status: 200, body });
      const e = await testTool.rejectionOf(sms.send({ to: ADA, text }));
      assert.ok(e instanceof SmsProviderError, `${JSON.stringify(body)}: ${String(e)}`);
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e)['unknown'], [ADA]);
    }
  });

  test('[sms-t1505] credits that are no count leave the parts to the base', async () => {
    const sms = await connected();
    for (const credits of [undefined, 0, 'many', 1.5]) {
      api.next.push({
        status: 200,
        body: { status: 'sent', message_id: 42, sms_credits_used: credits },
      });
      const sent = await sms.send({ to: ADA, text: 'a'.repeat(161) });
      testMatch.same(sent.results, [{ to: ADA, isAccepted: true, messageId: '42', segments: 2 }]);
    }
  });
});

describe('errors', () => {
  test('[sms-t1506] the class of the status; the words of Jusibe stay out of the reason', async () => {
    const sms = await connected();
    const cases: [FakeAnswer, SmsErrorClass][] = [
      [errorOf(401), SmsAuthenticationError],
      [errorOf(400), SmsRejectedError],
      [errorOf(429), SmsQuotaError],
      [errorOf(500), SmsProviderError],
      [errorOf(502), SmsUnavailableError],
      [errorOf(503), SmsUnavailableError],
      [errorOf(504), SmsTimeoutError],
      // Under an error status nothing is a success.
      [
        { status: 500, body: { status: 'Sent', message_id: 'xeqd6rrd26', sms_credits_used: 1 } },
        SmsProviderError,
      ],
    ];
    for (const [answer, cls] of cases) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ADA, text }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${String(e)}`);
      assert.equal(e.params['reason'], undefined);
    }
  });

  test('[sms-t1507] a timeout and a 5xx leave the recipient unknown, refused credentials stop the rest unsent; nothing goes twice', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    for (const answer of ['hang', errorOf(500), errorOf(503)] as const) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ADA, text }));
      testMatch.same(outcomesOf(e)['unknown'], [ADA]);
      assert.equal(api.requests().length, before + 1);
    }
    const many = Array.from({ length: 6 }, (_, i) => `+23480000001${String(i).padStart(2, '0')}`);
    for (const number of many) {
      byNumber.set(`0${number.slice(4)}`, errorOf(401));
    }
    const e = await testTool.rejectionOf(sms.send({ to: many, text }));
    assert.ok(e instanceof SmsAuthenticationError);
    testMatch.same(outcomesOf(e)['unsent'], many);
  });

  test('[sms-t1508] the credentials are in no address and in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const off = SmsJusibe.named('off')
      .configure({ ...KEYS, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await off.connect();
    const failures: [SmsJusibe, FakeAnswer | undefined][] = [
      [sms, errorOf(401)],
      [sms, errorOf(500)],
      [sms, 'hang'],
      [off, undefined],
    ];
    for (const [connection, answer] of failures) {
      for (const run of [() => connection.send({ to: ADA, text }), () => connection.ping()]) {
        if (answer !== undefined) {
          api.next.push(answer);
        }
        const e = await testTool.rejectionOf(run);
        const shown = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
        for (const secret of [KEYS.accessToken, BASIC.slice(6)]) {
          assert.equal(shown.includes(secret), false, String(e));
        }
      }
    }
    assert.ok(api.requests().every((r) => !r.url.includes('velo')));
  });
});

describe('connect and ping', () => {
  test('[sms-t1509] ping reads the credits', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/get_credits');
    assert.equal(request.headers.authorization, BASIC);
    api.next.push({ status: 200, body: { sms_credits: 0 } });
    await sms.ping();
    api.next.push(errorOf(401));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t1510] no public key or no access token stops the connect', async () => {
    for (const [name, missing] of [
      ['no-key', { publicKey: ' ' }],
      ['no-token', { accessToken: '' }],
    ] as const) {
      const none = SmsJusibe.named(name)
        .configure({ ...KEYS, ...missing })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.jusibe.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1511] the config and the address; no delivery reports', async () => {
    assert.equal(SMS_JUSIBE_CONFIG, 'leyyo.sms.jusibe.SmsJusibeConfig');
    assert.equal(typeof SmsJusibeConfig, 'function');
    assert.equal(SMS_JUSIBE_BASE_URL, 'https://jusibe.com/smsapi');
    const sms = await connected();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: '' })),
      'leyyo.sms.report.unsupported',
    );
  });
});
