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
  type SmsMessage,
} from '@leyyo/sms';
import {
  SMS_EBULKSMS_BASE_URL,
  SMS_EBULKSMS_CONFIG,
  SmsEbulksms,
  SmsEbulksmsConfig,
  type SmsEbulksmsOptions,
} from '@leyyo/sms-ebulksms';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, bodyOf, KEYS, numberOf, sentOf } from './ebulksms-api.ts';

/** The answers of single recipients, by the number the request carries. */
const byNumber = new Map<string, TestHttpReply>();

const api = useFakeApi((r) => byNumber.get(numberOf(r)) ?? sentOf());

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

/** An EbulkSMS connection to the fake, open. */
async function connected(extra: Partial<SmsEbulksmsOptions> = {}): Promise<SmsEbulksms> {
  attachFetch();
  const sms = SmsEbulksms.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

describe('the request', () => {
  test('[sms-t1786] one call per recipient, the credentials in the body, the number without its plus; its own id', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({ to: [ADA, OBI], text, reference: 'R-1001', tags: ['rental'] });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, '/sendsms.json');
      assert.ok(String(request.headers['content-type']).startsWith('application/json'));
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
    }
    const ids = new Map(sent.results.map((r) => [r.to, r.messageId]));
    assert.equal(new Set(ids.values()).size, 2);
    const own = requests.map(bodyOf).find((b) => b.SMS.recipients.gsm[0]?.msidn === ADA.slice(1));
    assert.match(ids.get(ADA) ?? '', /^[0-9a-f]{30}$/);
    testMatch.same(own, {
      SMS: {
        auth: { username: KEYS.username, apikey: KEYS.apiKey },
        message: { sender: 'Velo', messagetext: text, flash: '0' },
        recipients: { gsm: [{ msidn: '2348000000001', msgid: ids.get(ADA) }] },
        dndsender: '0',
      },
    });
    testMatch.same(sent.accepted, [ADA, OBI]);
  });

  test('[sms-t1787] a number as the sender without its plus, a foreign recipient, and dndSender', async () => {
    const sms = await connected({ dndSender: true });
    const before = api.requests().length;
    await sms.send({ to: '+12025550142', text, from: OBI });
    await sms.send({ to: ADA, text, from: '8584' });
    const [first, second] = api.requests().slice(before).map(bodyOf);
    assert.equal(first?.SMS.message['sender'], '2348000000002');
    assert.equal(first.SMS.recipients.gsm[0]?.msidn, '12025550142');
    assert.equal(first.SMS.dndsender, '1');
    assert.equal(second?.SMS.message['sender'], '8584');
  });

  test('[sms-t1788] a text with other characters goes as it is; four parts are the most', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: ADA, text: 'Ẹ káàbọ̀ & "50%" 🚲' });
    assert.equal(bodyOf(api.requests()[before]).SMS.message['messagetext'], 'Ẹ káàbọ̀ & "50%" 🚲');
    const sent = await sms.send({ to: ADA, text: 'a'.repeat(612) });
    assert.equal(sent.results[0]?.segments, 4);
    const e = await testTool.rejectionOf(sms.send({ to: ADA, text: 'a'.repeat(613) }));
    assert.ok(e instanceof SmsInvalidError);
    assert.equal(e.params['field'], 'text');
  });

  test('[sms-t1789] refused before the call: no sender, a long numeric one, a template, a send time, a validity', async () => {
    const sms = await connected();
    const bare = SmsEbulksms.named('bare')
      .configure({ ...KEYS, from: undefined, baseUrl: api.url() })
      .attach();
    await bare.connect();
    const before = api.requests().length;
    const cases: [string, SmsEbulksms, SmsMessage][] = [
      ['from', bare, { to: ADA, text }],
      ['from', sms, { to: ADA, text, from: '+234800000000012' }],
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
  test('[sms-t1790] a number EbulkSMS refuses, or counts as none, is a refused result; the others go', async () => {
    const sms = await connected();
    for (const [answer, reason] of [
      [answerOf('INVALID_RECIPIENT'), 'INVALID_RECIPIENT'],
      [answerOf('SUCCESS', { totalsent: '0', cost: '0' }), 'no-valid-recipient'],
      [answerOf('SUCCESS', { totalsent: 0 }), 'no-valid-recipient'],
    ] as const) {
      byNumber.set(OBI.slice(1), answer);
      const sent = await sms.send({ to: [ADA, OBI], text });
      testMatch.same(sent.accepted, [ADA]);
      testMatch.same(sent.refused, [OBI]);
      assert.equal(sent.results[1]?.reason, reason);
    }
  });

  test('[sms-t1791] a success without a count, and one named as text, are accepted', async () => {
    const sms = await connected();
    const bodies = [
      { response: { status: 'SUCCESS' } },
      JSON.stringify({ response: { status: 'SUCCESS', totalsent: 1, cost: 1 } }),
    ];
    for (const body of bodies) {
      api.next.push({ status: 200, body });
      testMatch.same((await sms.send({ to: ADA, text })).accepted, [ADA]);
    }
  });

  test('[sms-t1792] a 200 that is not a documented one is an error and leaves the recipient unknown', async () => {
    const sms = await connected();
    const bodies: [string | object, string][] = [
      [{ response: { status: 'VELO_STATUS' } }, 'VELO_STATUS'],
      [{ response: { status: 'Your words (fake)' } }, 'not-answered'],
      [{ response: { totalsent: '1' } }, 'not-answered'],
      [{ status: 'SUCCESS' }, 'not-answered'],
      [{ response: null }, 'not-answered'],
      ['<html></html>', 'not-answered'],
      ['', 'not-answered'],
    ];
    for (const [body, reason] of bodies) {
      api.next.push({ status: 200, body });
      const e = await testTool.rejectionOf(sms.send({ to: ADA, text }));
      assert.ok(e instanceof SmsProviderError, `${JSON.stringify(body)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason);
      testMatch.same(outcomesOf(e)['unknown'], [ADA]);
    }
  });
});

describe('errors', () => {
  test('[sms-t1793] the statuses of EbulkSMS first (in a 200, as text, under an error), then the HTTP status', async () => {
    const sms = await connected();
    const cases: [FakeAnswer, SmsErrorClass, string | undefined][] = [
      [answerOf('MISSING_USERNAME'), SmsAuthenticationError, 'MISSING_USERNAME'],
      [answerOf('MISSING_APIKEY'), SmsAuthenticationError, 'MISSING_APIKEY'],
      [answerOf('AUTH_FAILURE'), SmsAuthenticationError, 'AUTH_FAILURE'],
      [answerOf('MISSING_RECIPIENT'), SmsInvalidNumberError, 'MISSING_RECIPIENT'],
      [answerOf('INVALID_RECIPIENT'), SmsInvalidNumberError, 'INVALID_RECIPIENT'],
      [answerOf('INVALID_JSON'), SmsRejectedError, 'INVALID_JSON'],
      [answerOf('UNKNOWN_CONTENTTYPE'), SmsRejectedError, 'UNKNOWN_CONTENTTYPE'],
      [answerOf('MISSING_SENDER'), SmsRejectedError, 'MISSING_SENDER'],
      [answerOf('INVALID_SENDER'), SmsRejectedError, 'INVALID_SENDER'],
      [answerOf('MISSING_MESSAGE'), SmsRejectedError, 'MISSING_MESSAGE'],
      [answerOf('INVALID_MESSAGE'), SmsRejectedError, 'INVALID_MESSAGE'],
      [answerOf('INSUFFICIENT_CREDIT'), SmsQuotaError, 'INSUFFICIENT_CREDIT'],
      [answerOf('UNKNOWN_ERROR'), SmsProviderError, 'UNKNOWN_ERROR'],
      [{ status: 200, body: 'AUTH_FAILURE' }, SmsAuthenticationError, 'AUTH_FAILURE'],
      [answerOf('INSUFFICIENT_CREDIT', {}, 400), SmsQuotaError, 'INSUFFICIENT_CREDIT'],
      [{ status: 401, body: 'Unauthorized' }, SmsAuthenticationError, undefined],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError, undefined],
      [{ status: 500, body: '<html></html>' }, SmsProviderError, undefined],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError, undefined],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError, undefined],
    ];
    for (const [answer, cls, reason] of cases) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ADA, text }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(answer));
    }
  });

  test('[sms-t1794] a timeout and a 5xx leave the recipient unknown, refused credentials stop the rest unsent; nothing goes twice', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    for (const answer of [
      'hang',
      { status: 503, body: 'Service Unavailable' },
      // Under an error status nothing is a success.
      answerOf('SUCCESS', { totalsent: '1' }, 500),
    ] as const) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ADA, text }));
      testMatch.same(outcomesOf(e)['unknown'], [ADA]);
      assert.equal(api.requests().length, before + 1);
    }
    const many = Array.from({ length: 6 }, (_, i) => `+23480000001${String(i).padStart(2, '0')}`);
    for (const number of many) {
      byNumber.set(number.slice(1), answerOf('AUTH_FAILURE'));
    }
    const e = await testTool.rejectionOf(sms.send({ to: many, text }));
    assert.ok(e instanceof SmsAuthenticationError);
    testMatch.same(outcomesOf(e)['unsent'], many);
  });

  test('[sms-t1795] the credentials are in no address and in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const off = SmsEbulksms.named('off')
      .configure({ ...KEYS, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await off.connect();
    const failures: [SmsEbulksms, FakeAnswer | undefined][] = [
      [sms, answerOf('AUTH_FAILURE')],
      [sms, answerOf('AUTH_FAILURE', {}, 401)],
      [sms, { status: 500, body: 'Error' }],
      [sms, 'hang'],
      [off, undefined],
    ];
    for (const [connection, answer] of failures) {
      if (answer !== undefined) {
        api.next.push(answer);
      }
      const e = await testTool.rejectionOf(connection.send({ to: ADA, text }));
      const shown = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
      for (const secret of [KEYS.apiKey, KEYS.username]) {
        assert.equal(shown.includes(secret), false, String(e));
      }
    }
    assert.ok(api.requests().every((r) => !r.url.includes('velo')));
    await assert.rejects(off.send({ to: ADA, text }), SmsUnavailableError);
  });
});

describe('connect and ping', () => {
  test('[sms-t1796] ping makes no call: the balance would need the key in its address', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    assert.equal(api.requests().length, before);
  });

  test('[sms-t1797] no username or no API key stops the connect', async () => {
    for (const [name, missing] of [
      ['no-user', { username: ' ' }],
      ['no-key', { apiKey: '' }],
    ] as const) {
      const none = SmsEbulksms.named(name)
        .configure({ ...KEYS, ...missing })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.ebulksms.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t1798] the config and the address; no delivery reports', async () => {
    assert.equal(SMS_EBULKSMS_CONFIG, 'leyyo.sms.ebulksms.SmsEbulksmsConfig');
    assert.equal(typeof SmsEbulksmsConfig, 'function');
    assert.equal(SMS_EBULKSMS_BASE_URL, 'https://api.ebulksms.com');
    const sms = await connected();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: '' })),
      'leyyo.sms.report.unsupported',
    );
  });
});
