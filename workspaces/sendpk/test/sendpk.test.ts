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
  SMS_SENDPK_BASE_URL,
  SMS_SENDPK_CONFIG,
  SmsSendpk,
  SmsSendpkConfig,
  type SmsSendpkOptions,
} from '@leyyo/sms-sendpk';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { formOf, KEYS, lineOf, sentOf } from './sendpk-api.ts';

/** The numbers the fake answers otherwise, whatever the order the calls come in. */
const byNumber = new Map<string, Exclude<FakeAnswer, 'hang'>>();

const api = useFakeApi(
  (request) => byNumber.get(formOf(request)['mobile'] ?? '') ?? sentOf(request),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
});

// Obviously made-up Pakistani numbers: 0300 000 00xx.
const ALI = '+923000000001';
const SARA = '+923000000002';
const ZARA = '+923000000003';

const template = { id: '482', data: { name: 'Aslam', otp: '1234' } };

/** A SendPK connection to the fake, open. */
async function connected(extra: Partial<SmsSendpkOptions> = {}): Promise<SmsSendpk> {
  attachFetch();
  const sms = SmsSendpk.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

describe('the request', () => {
  test('[sms-t1346] one form per recipient with the key in the body, an id per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [ALI, SARA],
      template,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, '/api/sms.php');
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
    }
    const own = requests.map(formOf).find((f) => f['mobile'] === '923000000001');
    testMatch.same(own, {
      api_key: KEYS.apiKey,
      sender: '8584',
      mobile: '923000000001',
      template_id: '482',
      message: '{"name":"Aslam","otp":"1234"}',
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId]),
      [
        [ALI, true, '290001'],
        [SARA, true, '290002'],
      ],
    );
  });

  test('[sms-t1347] type=unicode for a value GSM-7 cannot hold, or always with the option; ported from the option', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: ALI, template: { id: '7', data: { name: 'اسلم' } }, from: 'Velo Rent' });
    await sms.send({ to: ALI, template: { id: '7' } });
    const always = SmsSendpk.named('urdu')
      .configure({ ...KEYS, baseUrl: api.url(), unicode: true, ported: true })
      .attach();
    await always.connect();
    await always.send({ to: ALI, template });
    const [urdu, plain, forced] = api.requests().slice(before).map(formOf);
    assert.equal(urdu?.['type'], 'unicode');
    assert.equal(urdu['message'], '{"name":"اسلم"}');
    assert.equal(urdu['sender'], 'Velo Rent');
    assert.equal(urdu['ported'], undefined);
    assert.ok(plain !== undefined);
    assert.equal(plain['type'], undefined);
    // A template without values still needs a message.
    assert.equal(plain['message'], '{}');
    assert.equal(forced?.['type'], 'unicode');
    assert.equal(forced['ported'], '1');
  });

  test('[sms-t1348] refused before the call: a text, no sender or a phone number, a send time, a validity', async () => {
    const sms = await connected();
    const bare = SmsSendpk.named('bare')
      .configure({ apiKey: KEYS.apiKey, baseUrl: api.url() })
      .attach();
    await bare.connect();
    const before = api.requests().length;
    const cases: [string, SmsSendpk, SmsMessage][] = [
      ['text', sms, { to: ALI, text: 'Hi' }],
      ['from', bare, { to: ALI, template }],
      ['from', sms, { to: ALI, template, from: '+923000000009' }],
      ['send-at', sms, { to: ALI, template, sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', sms, { to: ALI, template, validityMs: 3_600_000 }],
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
  test('[sms-t1349] a number SendPK refuses is a refused result; the others go', async () => {
    const sms = await connected();
    byNumber.set('923000000002', lineOf('7'));
    byNumber.set('923000000003', lineOf('12:Ported Number Coverage (MNP) is not available.'));
    const sent = await sms.send({ to: [ALI, SARA, ZARA], template });
    testMatch.same(sent.accepted, [ALI]);
    testMatch.same(sent.refused, [SARA, ZARA]);
    testMatch.same(
      sent.results.map((r) => r.reason),
      [undefined, 'sendpk-7', 'sendpk-12'],
    );
  });

  test('[sms-t1350] an answer without an id or a code is unknown, never accepted; no credit stops the rest unsent', async () => {
    const sms = await connected();
    for (const line of ['OK', 'OK ID:', 'ID:29346', '', '<html></html>', '29346', '3', '11:x']) {
      api.next.push(lineOf(line));
      const e = await testTool.rejectionOf(sms.send({ to: ALI, template }));
      assert.ok(e instanceof SmsProviderError, `${line}: ${String(e)}`);
      testMatch.same(outcomesOf(e)['unknown'], [ALI], line);
    }
    const many = Array.from({ length: 6 }, (_, i) => `+92300000001${String(i)}`);
    for (const number of many) {
      byNumber.set(number.slice(1), lineOf('8'));
    }
    const e = await testTool.rejectionOf(sms.send({ to: many, template }));
    assert.ok(e instanceof SmsQuotaError);
    testMatch.same(outcomesOf(e)['unsent'], many);
  });
});

describe('errors', () => {
  test('[sms-t1351] the code of the answer first (also in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [FakeAnswer, SmsErrorClass, string | undefined][] = [
      [lineOf('1'), SmsAuthenticationError, 'sendpk-1'],
      [lineOf('1:API key is invalid', 403), SmsAuthenticationError, 'sendpk-1'],
      [lineOf('2'), SmsAuthenticationError, 'sendpk-2'],
      [lineOf('4'), SmsRejectedError, 'sendpk-4'],
      [lineOf('5'), SmsInvalidNumberError, 'sendpk-5'],
      [lineOf('6'), SmsRejectedError, 'sendpk-6'],
      [lineOf(' 7 \n'), SmsInvalidNumberError, 'sendpk-7'],
      [lineOf('8', 400), SmsQuotaError, 'sendpk-8'],
      // A line that came as a JSON number.
      [lineOf('8', 200, 'application/json'), SmsQuotaError, 'sendpk-8'],
      [lineOf('9'), SmsRejectedError, 'sendpk-9'],
      [lineOf('12: not allowed'), SmsRejectedError, 'sendpk-12'],
      [lineOf('99'), SmsProviderError, 'sendpk-99'],
      [lineOf('Forbidden', 403), SmsAuthenticationError, undefined],
      [lineOf('Too many', 429), SmsQuotaError, undefined],
      [lineOf('Oops', 500), SmsProviderError, undefined],
      [lineOf('Service Unavailable', 503), SmsUnavailableError, undefined],
      [lineOf('Gateway Timeout', 504), SmsTimeoutError, undefined],
      // `OK` under an error status is no success.
      [lineOf('OK ID:1', 500), SmsProviderError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ALI, template }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1352] a timeout and a 5xx leave the recipient unknown, and nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    for (const answer of ['hang', lineOf('Oops', 500), lineOf('Down', 503)] as const) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ALI, template }));
      testMatch.same(outcomesOf(e)['unknown'], [ALI]);
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1353] the API key is in no address and in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const off = SmsSendpk.named('off')
      .configure({ ...KEYS, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await off.connect();
    const failures: [SmsSendpk, FakeAnswer | undefined][] = [
      [sms, lineOf('1')],
      [sms, lineOf('Oops', 500)],
      [sms, 'hang'],
      [off, undefined],
    ];
    for (const [connection, answer] of failures) {
      for (const run of [() => connection.send({ to: ALI, template }), () => connection.ping()]) {
        if (answer !== undefined) {
          api.next.push(answer);
        }
        const e = await testTool.rejectionOf(run);
        const text = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
        for (const key of [KEYS.apiKey, encodeURIComponent(KEYS.apiKey)]) {
          assert.equal(text.includes(key), false, String(e));
        }
      }
    }
    assert.ok(api.requests().every((r) => !r.url.includes('key')));
  });
});

describe('ping', () => {
  test('[sms-t1354] reads the balance; 1 and 2 are a refused key, another number a credit', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/api/balance.php');
    testMatch.same(formOf(request), { api_key: KEYS.apiKey });
    for (const credit of ['0', '8', '12', '1.00', '1,250.50']) {
      api.next.push(lineOf(credit));
      await sms.ping();
    }
    for (const line of ['1', '2', '1:API key is invalid']) {
      api.next.push(lineOf(line));
      await assert.rejects(sms.ping(), SmsAuthenticationError, line);
    }
    api.next.push(lineOf('<html></html>'));
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t1355] no API key stops the connect', async () => {
    const none = SmsSendpk.named('no-key').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.sendpk.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t1356] the config and the address; no delivery reports', async () => {
    assert.equal(SMS_SENDPK_CONFIG, 'leyyo.sms.sendpk.SmsSendpkConfig');
    assert.equal(typeof SmsSendpkConfig, 'function');
    assert.equal(SMS_SENDPK_BASE_URL, 'https://sendpk.com');
    const sms = await connected();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: '' })),
      'leyyo.sms.report.unsupported',
    );
  });
});
