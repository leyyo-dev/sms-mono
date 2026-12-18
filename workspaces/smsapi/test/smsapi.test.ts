import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { provider } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsAuthenticationError,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
} from '@leyyo/sms';
import {
  SMS_SMSAPI_BASE_URL,
  SMS_SMSAPI_BASE_URL_PL,
  SMS_SMSAPI_CONFIG,
  SMS_SMSAPI_MAX_RECIPIENTS,
  SmsSmsapi,
  SmsSmsapiConfig,
  type SmsSmsapiOptions,
} from '@leyyo/sms-smsapi';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, formOf, KEYS, profileOf, sentOf, unauthorized } from './smsapi-api.ts';

/** The errors the fake answers for the recipients of the next send. */
let errors: (number | null)[] = [];
/** The numbers the fake leaves out of its next answer. */
let left: string[] = [];

const api = useFakeApi((request) =>
  request.path === '/profile'
    ? profileOf()
    : sentOf(request, api.delivered, { errors, left, parts: 2 }),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  errors = [];
  left = [];
});

/** An SMSAPI connection to the fake, open. */
async function connected(extra: Partial<SmsSmsapiOptions> = {}): Promise<SmsSmsapi> {
  attachFetch();
  const sms = SmsSmsapi.configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t720] one form to every recipient, the token as Bearer; ids and parts per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected({ notifyUrl: 'https://velo.example/sms' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const soon = new Date(Math.floor(Date.now() / 1000) * 1000 + 60 * 60 * 1000);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      sendAt: soon,
      validityMs: 2 * 60 * 60 * 1000,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/sms.do');
    assert.equal(request.headers.authorization, `Bearer ${KEYS.token}`);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(
      String(request.headers['content-type']).startsWith('application/x-www-form-urlencoded'),
    );
    const at = soon.getTime() / 1000;
    testMatch.same(formOf(request), {
      to: '12025550142,447700900123',
      from: 'Velo',
      message: 'Your bike waits at the branch.',
      format: 'json',
      encoding: 'utf-8',
      date: String(at),
      expiration_date: String(at + 2 * 60 * 60),
      idx: 'R-1001',
      notify_url: 'https://velo.example/sms',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('6')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t721] only the given fields; a long text gets max_parts, a numeric sender loses its +', async () => {
    const sms = await connected({ from: '+12025550100' });
    const before = api.requests().length;
    await sms.send({ to: '+12025550142', text: 'Hi' });
    await sms.send({ to: '+12025550142', text: 'a'.repeat(153 * 7) });
    const [short, long] = api.requests().slice(before);
    testMatch.same(formOf(short), {
      to: '12025550142',
      from: '12025550100',
      message: 'Hi',
      format: 'json',
      encoding: 'utf-8',
    });
    assert.equal(formOf(long)['max_parts'], '10');
  });

  test('[sms-t722] a recipient with an error or left out of the answer is a refused result', async () => {
    const sms = await connected();
    errors = [null, 57];
    left = ['447700900789'];
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123', '+447700900789'],
      text: 'Hi',
    });
    assert.equal(sent.results.length, 3);
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+447700900123', '+447700900789']);
    testMatch.same(
      sent.results.map((r) => r.reason ?? null),
      [null, '57', '13'],
    );
  });

  test('[sms-t723] every recipient refused: the class of the first code', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [13, SmsInvalidNumberError],
      [57, SmsRejectedError],
      [14, SmsAuthenticationError],
      [103, SmsQuotaError],
      [201, SmsProviderError],
      [4242, SmsRejectedError],
    ];
    for (const [code, cls] of cases) {
      errors = [code];
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
      assert.equal(e.params['reason'], String(code));
    }
  });

  test('[sms-t724] refused before the call: a template, a long text, too many recipients, validity, schedule, reference', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_SMSAPI_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(4, '0')}`,
    );
    const cases: [string, Parameters<SmsSmsapi['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      // 11 parts of 153 GSM-7 characters.
      ['text', { to: '+12025550142', text: 'a'.repeat(153 * 10 + 1) }],
      ['to', { to: many, text: 'Hi' }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 15 * 60_000 - 1 }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 72 * 3_600_000 + 1 }],
      [
        'send-at',
        { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 91 * 86_400_000) },
      ],
      ['reference', { to: '+12025550142', text: 'Hi', reference: 'R-1|R-2' }],
      ['reference', { to: '+12025550142', text: 'Hi', reference: 'r'.repeat(256) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[sms-t725] the codes of SMSAPI first (also in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(13), SmsInvalidNumberError],
      [errorOf(11), SmsRejectedError],
      [errorOf(14), SmsAuthenticationError],
      [errorOf(101), SmsAuthenticationError],
      [errorOf(105), SmsAuthenticationError],
      [errorOf(103), SmsQuotaError],
      [errorOf(202), SmsQuotaError],
      [errorOf(999), SmsProviderError],
      [errorOf(4242), SmsProviderError],
      [unauthorized(), SmsAuthenticationError],
      [errorOf(103, 400), SmsQuotaError],
      [errorOf(4242, 400), SmsRejectedError],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    api.next.push({ status: 200, body: { count: 1 } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t726] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t727] no token stops the connect', async () => {
    attachFetch();
    const sms = SmsSmsapi.named('no-token').configure({ token: '', baseUrl: api.url() }).attach();
    assert.equal(await testTool.rejectionCodeOf(sms.connect()), 'leyyo.sms.smsapi.missing-token');
  });

  test('[sms-t728] ping reads the profile with the token; a refused token fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/profile');
    assert.equal(request.headers.authorization, `Bearer ${KEYS.token}`);
    api.next.push(unauthorized());
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push(errorOf(101));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t732] the config and the addresses', () => {
    assert.equal(SMS_SMSAPI_CONFIG, 'leyyo.sms.smsapi.SmsSmsapiConfig');
    assert.equal(typeof SmsSmsapiConfig, 'function');
    assert.equal(SMS_SMSAPI_BASE_URL, 'https://api.smsapi.com');
    assert.equal(SMS_SMSAPI_BASE_URL_PL, 'https://api.smsapi.pl');
    assert.equal(SMS_SMSAPI_MAX_RECIPIENTS, 10_000);
  });
});
