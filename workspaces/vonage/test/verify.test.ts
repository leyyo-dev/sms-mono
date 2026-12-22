import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, provider, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsVerifyAuthenticationError,
  SmsVerifyInvalidError,
  SmsVerifyNotFoundError,
  SmsVerifyProviderError,
  SmsVerifyQuotaError,
  SmsVerifyRejectedError,
  SmsVerifyUnavailableError,
  smsVerifies,
  type SmsVerifyErrorClass,
} from '@leyyo/sms/verify';
import type { TestHttpReply } from '@leyyo/test';
import {
  SMS_VERIFY_VONAGE_BASE_URL,
  SMS_VERIFY_VONAGE_CONFIG,
  SmsVerifyVonage,
  SmsVerifyVonageConfig,
  type SmsVerifyVonageOptions,
} from '@leyyo/sms-vonage/verify';
import { attachFetch } from './fake-api.ts';
import { problemOf, useFakeVerify, VERIFY_BASIC, VERIFY_KEYS } from './fake-verify-api.ts';

const fake = useFakeVerify();
const { api } = fake;

afterEach(() => {
  smsVerifies.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  api.next.length = 0;
});

/** A Vonage verification connection to the fake, open. */
async function connected(extra: Partial<SmsVerifyVonageOptions> = {}): Promise<SmsVerifyVonage> {
  attachFetch();
  const verify = SmsVerifyVonage.configure({
    ...VERIFY_KEYS,
    baseUrl: api.url(),
    ...extra,
  }).attach();
  await verify.connect();
  return verify;
}

/** A code the fake never gives for `code`. */
const wrongOf = (code: string): string => (code === '0000' ? '1111' : '0000');

describe('the requests', () => {
  test('[sms-t1074] a code is asked with POST /v2/verify: Basic of the key, the brand and a workflow of one sms step; the options that have a value', async () => {
    const verify = await connected();
    const sent = await verify.sendCode({ to: '+44 7700 900123' });
    const [request] = api.requests().slice(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v2/verify');
    assert.equal(request.headers.authorization, VERIFY_BASIC);
    assert.match(request.headers['content-type'] ?? '', /^application\/json/);
    testMatch.same(request.body, {
      brand: 'Velo',
      workflow: [{ channel: 'sms', to: '447700900123' }],
    });
    testMatch.same(sent, {
      verificationId: 'c11236f4-00bf-4b89-84ba-000000000001',
      to: '+447700900123',
      channel: 'sms',
      status: 'pending',
    });
    await verify.close();
    smsVerifies.$testReset();

    const full = await connected({
      codeLength: 6,
      channelTimeoutMs: 300_000,
      templateId: '4ed3027d-8762-44a0-aa3f-c393717413a4',
      from: '+12025550100',
      entityId: '1101407360000017170',
      contentId: '1107158078772563946',
    });
    await full.sendCode({ to: '+447700900123', locale: 'en-GB' });
    testMatch.same(api.requests().at(-1)?.body, {
      brand: 'Velo',
      workflow: [
        {
          channel: 'sms',
          to: '447700900123',
          from: '12025550100',
          entity_id: '1101407360000017170',
          content_id: '1107158078772563946',
        },
      ],
      locale: 'en-gb',
      code_length: 6,
      channel_timeout: 300,
      template_id: '4ed3027d-8762-44a0-aa3f-c393717413a4',
    });
    assert.match(fake.codeOf('c11236f4-00bf-4b89-84ba-000000000002'), /^\d{6}$/);
  });

  test('[sms-t1075] a voice step carries only the number, an email step the address and its sender; the template goes with sms only', async () => {
    const verify = await connected({
      templateId: '4ed3027d-8762-44a0-aa3f-c393717413a4',
      from: 'Velo',
      emailFrom: 'no-reply@velo.example',
    });
    assert.deepEqual(verify.channels, ['sms', 'voice', 'email']);
    const call = await verify.sendCode({ to: '+12025550142', channel: 'voice' });
    testMatch.same(api.requests().at(-1)?.body, {
      brand: 'Velo',
      workflow: [{ channel: 'voice', to: '12025550142' }],
    });
    assert.deepEqual([call.to, call.channel], ['+12025550142', 'voice']);
    const mail = await verify.sendCode({ to: 'rider@velo.example', channel: 'email' });
    testMatch.same(api.requests().at(-1)?.body, {
      brand: 'Velo',
      workflow: [{ channel: 'email', to: 'rider@velo.example', from: 'no-reply@velo.example' }],
    });
    assert.deepEqual([mail.to, mail.channel], ['rider@velo.example', 'email']);
  });

  test('[sms-t1076] a code is checked with POST /v2/verify/{request_id}; 200 approves, and the request is gone after', async () => {
    const verify = await connected();
    const { verificationId } = await verify.sendCode({ to: '+447700900123' });
    const code = fake.codeOf(verificationId);
    const checked = await verify.checkCode({ verificationId, code });
    const [request] = api.requests().slice(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, `/v2/verify/${verificationId}`);
    assert.equal(request.headers.authorization, VERIFY_BASIC);
    testMatch.same(request.body, { code });
    testMatch.same(checked, { verificationId, status: 'approved', isApproved: true });
    // Verified already: Vonage no longer finds it.
    const again = await testTool.rejectionOf(verify.checkCode({ verificationId, code }));
    assert.ok(again instanceof SmsVerifyNotFoundError, String(again));
    testMatch.like(again.params, {
      connection: 'main',
      driver: 'vonage',
      op: 'check',
      reason: 'request-not-found',
    });
    // An id is one segment of the path, whatever it holds.
    await assert.rejects(
      verify.checkCode({ verificationId: 'a/b?c', code }),
      SmsVerifyNotFoundError,
    );
    assert.equal(api.requests().at(-1)?.path, '/v2/verify/a%2Fb%3Fc');
    // A dot segment never reaches the client: it is no wrong code.
    const before = api.requests().length;
    for (const id of ['.', '..']) {
      const e = await testTool.rejectionOf(verify.checkCode({ verificationId: id, code }));
      assert.ok(e instanceof SmsVerifyInvalidError, String(e));
      assert.equal(e.params['field'], 'verification-id');
    }
    assert.equal(api.requests().length, before);
  });
});

describe('the answers of a check', () => {
  test('[sms-t1077] 400 is a wrong code that may be tried again, 410 the end of the workflow; neither is an error', async () => {
    const verify = await connected();
    const { verificationId } = await verify.sendCode({ to: '+447700900123' });
    const code = fake.codeOf(verificationId);
    const wrong = { verificationId, code: wrongOf(code) };
    testMatch.same(await verify.checkCode(wrong), {
      verificationId,
      status: 'pending',
      isApproved: false,
    });
    testMatch.same(await verify.checkCode(wrong), {
      verificationId,
      status: 'pending',
      isApproved: false,
    });
    // The third wrong code uses the tries up.
    testMatch.same(await verify.checkCode(wrong), {
      verificationId,
      status: 'failed',
      isApproved: false,
    });
    // Over: the right code no longer finds it.
    await assert.rejects(verify.checkCode({ verificationId, code }), SmsVerifyNotFoundError);
    assert.equal(verify.isConnected, true);
  });

  test('[sms-t1078] an error answer comes out as the class of its code, else of its status, the code as the reason', async () => {
    const verify = await connected();
    const cases: readonly (readonly [TestHttpReply, SmsVerifyErrorClass, string | undefined])[] = [
      [problemOf(401, 'unauthorized'), SmsVerifyAuthenticationError, 'unauthorized'],
      [problemOf(403), SmsVerifyAuthenticationError, undefined],
      [problemOf(402, 'low-balance'), SmsVerifyQuotaError, 'low-balance'],
      [problemOf(402), SmsVerifyQuotaError, undefined],
      [problemOf(409, 'concurrent'), SmsVerifyQuotaError, 'concurrent'],
      [problemOf(422, 'invalid-params'), SmsVerifyRejectedError, 'invalid-params'],
      [problemOf(429, 'throttled'), SmsVerifyQuotaError, 'throttled'],
      [problemOf(500, 'internal-error'), SmsVerifyProviderError, 'internal-error'],
      [{ status: 503, body: 'down (fake)' }, SmsVerifyUnavailableError, undefined],
      // Started, but without an id.
      [{ status: 202, body: {} }, SmsVerifyProviderError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(verify.sendCode({ to: '+447700900123' }));
      const label = `${String(reply.status)} ${String(reason)}`;
      assert.ok(e instanceof cls, `${label}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, label);
      testMatch.like(e.params, { connection: 'main', driver: 'vonage', op: 'send' });
    }
    // A step that takes no code is refused; it is no wrong code.
    api.next.push(problemOf(409, 'no-code'));
    const e = await testTool.rejectionOf(
      verify.checkCode({ verificationId: 'c11236f4-00bf-4b89-84ba-88b25df97315', code: '1234' }),
    );
    assert.ok(e instanceof SmsVerifyRejectedError, String(e));
    testMatch.like(e.params, { op: 'check', reason: 'no-code' });
  });
});

describe('the settings', () => {
  test('[sms-t1079] the config is read from SMS_VERIFY_VONAGE_*; the default address is api.nexmo.com', async () => {
    assert.equal(SMS_VERIFY_VONAGE_CONFIG, 'leyyo.sms.vonage.SmsVerifyVonageConfig');
    assert.equal(SMS_VERIFY_VONAGE_BASE_URL, 'https://api.nexmo.com');
    assert.equal(typeof SmsVerifyVonageConfig, 'function');
    config.load({
      sources: [
        testTool.source({
          SMS_VERIFY_VONAGE_API_KEY: 'velo1234',
          SMS_VERIFY_VONAGE_API_SECRET: 'velo-secret',
          SMS_VERIFY_VONAGE_BRAND: 'Velo Bikes',
          SMS_VERIFY_VONAGE_CODE_LENGTH: '8',
          SMS_VERIFY_VONAGE_CHANNEL_TIMEOUT_MS: '60000',
          SMS_VERIFY_VONAGE_FROM: 'Velo',
          SMS_VERIFY_VONAGE_BASE_URL: api.url(),
          SMS_VERIFY_VONAGE_CALL_TIMEOUT_MS: '2000',
        }),
      ],
    });
    attachFetch();
    const verify = SmsVerifyVonage.configure(SMS_VERIFY_VONAGE_CONFIG).attach();
    testMatch.like(verify.$leyyo.options(), {
      apiKey: 'velo1234',
      apiSecret: 'velo-secret',
      brand: 'Velo Bikes',
      codeLength: 8,
      channelTimeoutMs: 60_000,
      from: 'Velo',
      baseUrl: api.url(),
      callTimeoutMs: 2000,
    });
    // Not eager: its first call opens it.
    assert.equal(verify.isConnected, false);
    await verify.connect();
    await verify.sendCode({ to: '+447700900123' });
    const [request] = api.requests().slice(-1);
    assert.equal(request?.headers.authorization, VERIFY_BASIC);
    testMatch.same(request.body, {
      brand: 'Velo Bikes',
      workflow: [{ channel: 'sms', to: '447700900123', from: 'Velo' }],
      code_length: 8,
      channel_timeout: 60,
    });
  });

  test('[sms-t1080] a connection without its credentials or with a wrong brand, code length or channel timeout does not open', async () => {
    attachFetch();
    const cases: readonly (readonly [string, Partial<SmsVerifyVonageOptions>, string])[] = [
      ['no-key', { apiKey: '' }, 'leyyo.sms.vonage.verify-missing-credentials'],
      ['no-secret', { apiSecret: '' }, 'leyyo.sms.vonage.verify-missing-credentials'],
      ['no-brand', { brand: '' }, 'leyyo.sms.vonage.verify-invalid-brand'],
      ['long-brand', { brand: 'Velo Bikes of Izmir' }, 'leyyo.sms.vonage.verify-invalid-brand'],
      ['odd-brand', { brand: 'Velo: Bikes' }, 'leyyo.sms.vonage.verify-invalid-brand'],
      ['short-code', { codeLength: 3 }, 'leyyo.sms.vonage.verify-invalid-code-length'],
      ['long-code', { codeLength: 11 }, 'leyyo.sms.vonage.verify-invalid-code-length'],
      [
        'short-wait',
        { channelTimeoutMs: 14_999 },
        'leyyo.sms.vonage.verify-invalid-channel-timeout',
      ],
      [
        'long-wait',
        { channelTimeoutMs: 900_001 },
        'leyyo.sms.vonage.verify-invalid-channel-timeout',
      ],
    ];
    const before = api.requests().length;
    for (const [name, extra, code] of cases) {
      const verify = SmsVerifyVonage.named(name)
        .configure({ ...VERIFY_KEYS, baseUrl: api.url(), ...extra })
        .attach();
      assert.equal(await testTool.rejectionCodeOf(verify.connect()), code, name);
      assert.equal(verify.isConnected, false);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('transport policy (common-1660)', () => {
  test('[sms-t1081] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    const attach = (name: string, address: string, reason?: string): SmsVerifyVonage =>
      SmsVerifyVonage.named(name)
        .configure({
          ...VERIFY_KEYS,
          baseUrl: address,
          ...(reason === undefined ? {} : { insecure: { reason } }),
        })
        .attach();
    try {
      const plain = 'http://api.vendor.example';
      assert.equal(
        testTool.codeOf(() => attach('plain', plain)),
        'leyyo.core.transport.refused',
      );
      assert.equal(
        testTool.codeOf(() => attach('blank', plain, '')),
        'leyyo.core.transport.no-reason',
      );
      attach('excepted', plain, 'a fake of the provider on a closed network');
      attach('local', 'http://127.0.0.1:9');
      attach('secure', 'https://api.vendor.example');
      testMatch.like(transportPolicy.exceptions(), [
        {
          kind: 'vonage',
          name: 'excepted',
          address: plain,
          tls: 'none',
          reason: 'a fake of the provider on a closed network',
        },
      ]);
      assert.equal(transportPolicy.exceptions().length, 1);
    } finally {
      transportPolicy.$testReset();
    }
  });
});
