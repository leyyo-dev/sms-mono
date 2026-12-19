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
  SmsTimeoutError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
} from '@leyyo/sms';
import {
  SMS_ESMS_BALANCE_PATH,
  SMS_ESMS_BASE_URL,
  SMS_ESMS_CONFIG,
  SMS_ESMS_SEND_PATH,
  SmsEsms,
  SmsEsmsConfig,
  type SmsEsmsOptions,
} from '@leyyo/sms-esms';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, codeOf, KEYS, sentOf, statusOf } from './esms-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

const first = '+447700900123';
const second = '+12025550142';

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An eSMS connection to the fake, open. */
async function connected(extra: Partial<SmsEsmsOptions> = {}, name = 'main'): Promise<SmsEsms> {
  attachFetch();
  const sms = SmsEsms.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

/** The body of the one request a send made. */
async function sentBody(sms: SmsEsms, message: Parameters<SmsEsms['send']>[0]) {
  const before = api.requests().length;
  await sms.send(message);
  const requests = api.requests().slice(before);
  assert.equal(requests.length, 1);
  return bodyOf(requests[0]);
}

describe('the request', () => {
  test('[sms-t894] one JSON POST per recipient, the keys in the body, customer care type', async () => {
    const before = api.requests().length;
    const sms = await connected({ callbackUrl: 'https://hooks.example/sms/esms?secret=k' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [first, second],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.path, `/${SMS_ESMS_SEND_PATH}`);
      assert.ok(request.headers['content-type']?.startsWith('application/json'));
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.ok(!request.url.includes('secret-key'), request.url);
    }
    const bodies = requests.map((r) => bodyOf(r));
    testMatch.same(bodies[0], {
      ApiKey: KEYS.apiKey,
      SecretKey: KEYS.secretKey,
      Content: 'Your bike waits at the branch.',
      Phone: '447700900123',
      Brandname: 'Velo',
      SmsType: '2',
      IsUnicode: '0',
      CallbackUrl: 'https://hooks.example/sms/esms?secret=k',
    });
    assert.deepEqual(
      bodies.map((b) => b['Phone']),
      ['447700900123', '12025550142'],
    );
    // The reference and the tags are dropped.
    assert.ok(bodies.every((b) => !Object.values(b).includes('R-1001')));
    assert.ok(bodies.every((b) => b['RequestId'] === undefined && b['campaignid'] === undefined));
    testMatch.same(sent.accepted, [first, second]);
    assert.ok(sent.results.every((r) => /^[0-9a-f]{31}$/.test(r.messageId ?? '')));
  });

  test('[sms-t895] a Vietnamese number in its national form, Unicode, the sandbox and SendDate on Vietnam time', async () => {
    const sms = await connected({ sandbox: true });
    const plain = await sentBody(sms, { to: '+84901555012', text: 'Your bike waits.' });
    assert.equal(plain['Phone'], '0901555012');
    assert.equal(plain['Sandbox'], '1');
    assert.equal(plain['SendDate'], undefined);
    assert.equal(plain['CallbackUrl'], undefined);
    const unicode = await sentBody(sms, { to: first, text: 'Xe đạp của bạn đang chờ.' });
    assert.equal(unicode['IsUnicode'], '1');
    assert.equal(unicode['Content'], 'Xe đạp của bạn đang chờ.');
    const sendAt = new Date(Date.UTC(2099, 0, 2, 20, 30, 0));
    const scheduled = await sentBody(sms, { to: first, text: 'Later', sendAt });
    // 20:30 UTC is 03:30 of the next day in Vietnam (UTC+7).
    assert.equal(scheduled['SendDate'], '2099-01-03 03:30:00');
  });

  test('[sms-t896] refused before the call: no sender, a number as sender, a template, a validity', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const cases: [string, Parameters<SmsEsms['send']>[0]][] = [
      ['from', { to: first, text: 'Hi' }],
      ['from', { from: '+447700900100', to: first, text: 'Hi' }],
      ['template', { from: 'Velo', to: first, template: { id: 'T1' } }],
      ['validity', { from: 'Velo', to: first, text: 'Hi', validityMs: 3_600_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t897] a refused number is a refused result with the code; the others are sent', async () => {
    const sms = await connected();
    api.next.push(codeOf('108'));
    const sent = await sms.send({ to: [first, second], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    assert.equal(sent.results.find((r) => !r.isAccepted)?.reason, '108');
  });
});

describe('errors', () => {
  test('[sms-t898] the codes of eSMS first, in a 200 or with a status, then the status', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [codeOf('101', { ErrorMessage: 'Authorize Failed' }), SmsAuthenticationError],
      [codeOf('140'), SmsAuthenticationError],
      [codeOf('103'), SmsQuotaError],
      [codeOf('160'), SmsQuotaError],
      [codeOf('108'), SmsInvalidNumberError],
      [codeOf('104', { ErrorMessage: 'Brand name code is not exist' }), SmsRejectedError],
      [
        codeOf('146', { ErrorMessage: 'Sai template Brandname CSKH', SMSID: 'abc' }),
        SmsRejectedError,
      ],
      [codeOf('99'), SmsRejectedError],
      [codeOf('999'), SmsProviderError],
      [codeOf('100', {}), SmsProviderError],
      [codeOf('101', {}, 400), SmsAuthenticationError],
      [statusOf(200, JSON.stringify({ error: 'Invalid request' })), SmsProviderError],
      [statusOf(401), SmsAuthenticationError],
      [statusOf(429), SmsQuotaError],
      [statusOf(400), SmsRejectedError],
      [statusOf(500), SmsProviderError],
      [statusOf(503), SmsUnavailableError],
      [statusOf(504), SmsTimeoutError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: first, text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(reply.body)}: ${String(e)}`);
    }
    api.next.push(codeOf('103'));
    const quota = await testTool.rejectionOf(sms.send({ to: first, text: 'Hi' }));
    assert.ok(quota instanceof SmsQuotaError);
    assert.equal(quota.params['reason'], '103');
  });

  test('[sms-t899] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: first, text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t900] no credentials stop the connect', async () => {
    attachFetch();
    for (const [name, keys] of [
      ['no-api-key', { apiKey: ' ', secretKey: 's' }],
      ['no-secret-key', { apiKey: 'k', secretKey: '' }],
    ] as const) {
      const sms = SmsEsms.named(name).configure(keys).attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.esms.missing-credentials',
      );
    }
  });

  test('[sms-t901] ping reads the balance with the keys; a refused key fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    api.next.push({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ Balance: 36693, CodeResponse: '100', UserID: 9999 }),
    });
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, `/${SMS_ESMS_BALANCE_PATH}`);
    testMatch.same(bodyOf(request), { ApiKey: KEYS.apiKey, SecretKey: KEYS.secretKey });
    api.next.push({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ Balance: 0, CodeResponse: '101', ErrorMessage: 'Authorize Failed' }),
    });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t902] the config, the address and the paths', () => {
    assert.equal(SMS_ESMS_CONFIG, 'leyyo.sms.esms.SmsEsmsConfig');
    assert.equal(SMS_ESMS_BASE_URL, 'https://rest.esms.vn');
    assert.equal(SMS_ESMS_SEND_PATH, 'MainService.svc/json/SendMultipleMessage_V4_post_json/');
    assert.equal(SMS_ESMS_BALANCE_PATH, 'MainService.svc/json/GetBalance_json');
    assert.equal(typeof SmsEsmsConfig, 'function');
  });
});
