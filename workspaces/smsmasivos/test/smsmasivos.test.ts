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
  SMS_SMSMASIVOS_BASE_URL,
  SMS_SMSMASIVOS_CONFIG,
  SMS_SMSMASIVOS_MAX_RECIPIENTS,
  SmsSmsmasivos,
  SmsSmsmasivosConfig,
  type SmsSmsmasivosOptions,
} from '@leyyo/sms-smsmasivos';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, bodyOf, errorOf, KEYS, sentOf } from './smsmasivos-api.ts';

const api = useFakeApi(sentOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

// Obviously made-up Mexican numbers: 55 0000 00xx.
const ANA = '+525500000001';
const LUIS = '+525500000002';
const text = 'Tu bici te espera en la sucursal.';

/** An SMS Masivos connection to the fake, open. */
async function connected(extra: Partial<SmsSmsmasivosOptions> = {}): Promise<SmsSmsmasivos> {
  attachFetch();
  const sms = SmsSmsmasivos.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

describe('the request', () => {
  test('[sms-t1764] one call to every recipient, the key in its header, ten digits per number; a reference each', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: 'Velo', sandbox: true });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [ANA, LUIS, ANA],
      text,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/sms/send');
    assert.equal(request.headers['apikey'], KEYS.apiKey);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    testMatch.same(bodyOf(request), {
      message: text,
      numbers: '5500000001,5500000002',
      country_code: '52',
      sender: 'Velo',
      sandbox: 1,
    });
    testMatch.same(sent.results, [
      { to: ANA, isAccepted: true, messageId: 'ref-0001', segments: 1 },
      { to: LUIS, isAccepted: true, messageId: 'ref-0002', segments: 1 },
    ]);
  });

  test('[sms-t1765] only the given fields; the send time on the clock of Mexico City, rounded up to the second', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: ANA, text });
    // Mexico City is UTC-6 the whole year: 05:30 UTC is 23:30 of the day before.
    await sms.send({ to: ANA, text, sendAt: new Date('2027-07-01T05:30:00.001Z') });
    await sms.send({ to: ANA, text, sendAt: new Date('2027-01-01T06:00:00.000Z') });
    const [bare, summer, winter] = api.requests().slice(before).map(bodyOf);
    testMatch.same(bare, { message: text, numbers: '5500000001', country_code: '52' });
    assert.equal(summer?.['date'], '2027-06-30 23:30:01');
    assert.equal(winter?.['date'], '2027-01-01 00:00:00');
  });

  test('[sms-t1766] an accented text goes as it is and counts as the API sends it, without its accents', async () => {
    const sms = await connected();
    const before = api.requests().length;
    // `á`, `í`, `ó` and `ú` are not in the GSM alphabet: one of them would make a text Unicode.
    const accented = `${'á'.repeat(100)}¿Mañana aquí, según tu opción?`;
    const sent = await sms.send({ to: ANA, text: accented });
    assert.equal(bodyOf(api.requests()[before])['message'], accented);
    assert.equal(sent.results[0]?.segments, 1);
    // 160 characters fit; the ones of the extension table count twice.
    await sms.send({ to: ANA, text: 'a'.repeat(160) });
    for (const long of ['a'.repeat(161), `${'a'.repeat(159)}€`]) {
      await assert.rejects(sms.send({ to: ANA, text: long }), SmsInvalidError);
    }
  });

  test('[sms-t1767] an account with longer texts raises the limit', async () => {
    const sms = await connected({ maxTextLength: 306 });
    const sent = await sms.send({ to: ANA, text: 'a'.repeat(306) });
    assert.equal(sent.results[0]?.segments, 2);
    await assert.rejects(sms.send({ to: ANA, text: 'a'.repeat(307) }), SmsInvalidError);
  });

  test('[sms-t1768] refused before the call: a foreign or old number, a sender, a text, a template, a validity, too many', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_SMSMASIVOS_MAX_RECIPIENTS + 1 },
      (_, i) => `+5255000${String(i).padStart(5, '0')}`,
    );
    const cases: [string, SmsMessage][] = [
      // One foreign number refuses the whole message: nobody gets it.
      ['to', { to: [ANA, '+12025550142'], text }],
      // The old form of a mobile number, with a 1 after the country code.
      ['to', { to: '+5215500000001', text }],
      ['to', { to: many, text }],
      ['from', { to: ANA, text, from: LUIS }],
      ['from', { to: ANA, text, from: '25262' }],
      ['text', { to: ANA, text: 'Tu bici 🚲' }],
      ['text', { to: ANA, text: 'Велосипед' }],
      ['template', { to: ANA, template: { id: 'rental-ready' } }],
      ['validity', { to: ANA, text, validityMs: 3_600_000 }],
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
  test('[sms-t1769] recipients are matched by their number, not their place; one without a reference is not answered', async () => {
    const sms = await connected();
    api.next.push(answerOf(['5500000002', '5500000001']));
    const swapped = await sms.send({ to: [ANA, LUIS], text });
    testMatch.same(
      swapped.results.map((r) => [r.to, r.messageId]),
      [
        [ANA, 'ref-0001'],
        [LUIS, 'ref-0002'],
      ],
    );
    api.next.push(answerOf(['5500000002', '5500000009']));
    const partial = await sms.send({ to: [ANA, LUIS], text });
    testMatch.same(partial.accepted, [LUIS]);
    assert.equal(partial.results[0]?.isAccepted, false);
    assert.equal(partial.results[0].reason, 'not-answered');
  });

  test('[sms-t1770] a 200 that is no success is an error; without a known code the recipient is unknown', async () => {
    const sms = await connected();
    const bodies: (string | object)[] = [
      { success: false },
      { success: true },
      { success: true, references: [] },
      { success: true, references: [{ number: '525500000001' }, null, 'x'] },
      { success: 'true', references: [{ number: '525500000001', reference: 'r' }] },
      { success: false, code: 'velo_99', message: 'something (fake)' },
      { references: [{ number: '525500000001', reference: 'r' }] },
      '<html></html>',
      '',
    ];
    for (const body of bodies) {
      api.next.push({ status: 200, body });
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text }));
      assert.ok(e instanceof SmsProviderError, `${JSON.stringify(body)}: ${String(e)}`);
      testMatch.same(outcomesOf(e)['unknown'], [ANA]);
    }
  });
});

describe('errors', () => {
  test('[sms-t1771] the codes of SMS Masivos first (also in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [FakeAnswer, SmsErrorClass, string | undefined][] = [
      [errorOf('sms_02'), SmsRejectedError, 'sms_02'],
      [errorOf('sms_03'), SmsInvalidNumberError, 'sms_03'],
      [errorOf('sms_04'), SmsInvalidNumberError, 'sms_04'],
      [errorOf('sms_06', 402), SmsQuotaError, 'sms_06'],
      [errorOf('sms_07', 402), SmsQuotaError, 'sms_07'],
      [errorOf('sms_15'), SmsRejectedError, 'sms_15'],
      [errorOf('sms_16'), SmsRejectedError, 'sms_16'],
      [errorOf('auth_01', 401), SmsAuthenticationError, 'auth_01'],
      [errorOf('auth_05', 401), SmsAuthenticationError, 'auth_05'],
      [errorOf('rate_01', 429), SmsQuotaError, 'rate_01'],
      [errorOf('rate_limit_daily', 429), SmsQuotaError, 'rate_limit_daily'],
      [errorOf('sms_07', 200), SmsQuotaError, 'sms_07'],
      [errorOf('auth_05', 200), SmsAuthenticationError, 'auth_05'],
      [errorOf('velo_99', 200), SmsProviderError, 'velo_99'],
      [errorOf('velo_99', 402), SmsQuotaError, 'velo_99'],
      [errorOf('velo_99', 400), SmsRejectedError, 'velo_99'],
      // The words of the provider are no code.
      [errorOf('No tienes saldo'), SmsRejectedError, undefined],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError, undefined],
      [{ status: 500, body: 'Error' }, SmsProviderError, undefined],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError, undefined],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError, undefined],
    ];
    for (const [answer, cls, reason] of cases) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANA, text }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(answer));
    }
  });

  test('[sms-t1772] a timeout, a 5xx and a success under a 500 leave the recipients unknown; nothing goes twice', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const answers: FakeAnswer[] = [
      'hang',
      { status: 500, body: 'Error' },
      { ...answerOf(['5500000001']), status: 500 },
      { status: 503, body: 'Service Unavailable' },
    ];
    for (const answer of answers) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: [ANA, LUIS], text }));
      testMatch.same(outcomesOf(e)['unknown'], [ANA, LUIS]);
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1773] the API key is in no address and in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const off = SmsSmsmasivos.named('off')
      .configure({ ...KEYS, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await off.connect();
    const failures: [SmsSmsmasivos, FakeAnswer | undefined][] = [
      [sms, errorOf('auth_05', 401)],
      [sms, errorOf('sms_07', 200)],
      [sms, { status: 500, body: 'Error' }],
      [sms, 'hang'],
      [off, undefined],
    ];
    for (const [connection, answer] of failures) {
      for (const run of [() => connection.send({ to: ANA, text }), () => connection.ping()]) {
        if (answer !== undefined) {
          api.next.push(answer);
        }
        const e = await testTool.rejectionOf(run);
        const shown = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
        assert.equal(shown.includes(KEYS.apiKey), false, String(e));
      }
    }
    assert.ok(api.requests().every((r) => !r.url.includes('velo')));
    await assert.rejects(off.send({ to: ANA, text }), SmsUnavailableError);
  });
});

describe('connect and ping', () => {
  test('[sms-t1774] ping reads the credit; a refused key and another answer fail it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/credits/consult');
    assert.equal(request.headers['apikey'], KEYS.apiKey);
    api.next.push(errorOf('auth_05', 401));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push(errorOf('auth_01', 200));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t1775] no API key stops the connect', async () => {
    const none = SmsSmsmasivos.named('no-key').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.smsmasivos.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t1776] the config, the address and the limit', () => {
    assert.equal(SMS_SMSMASIVOS_CONFIG, 'leyyo.sms.smsmasivos.SmsSmsmasivosConfig');
    assert.equal(typeof SmsSmsmasivosConfig, 'function');
    assert.equal(SMS_SMSMASIVOS_BASE_URL, 'https://api.smsmasivos.com.mx');
    assert.equal(SMS_SMSMASIVOS_MAX_RECIPIENTS, 500);
  });
});
