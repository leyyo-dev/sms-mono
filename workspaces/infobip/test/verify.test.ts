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
  SMS_VERIFY_INFOBIP_CONFIG,
  SmsVerifyInfobip,
  SmsVerifyInfobipConfig,
  type SmsVerifyInfobipOptions,
} from '@leyyo/sms-infobip/verify';
import { attachFetch } from './fake-api.ts';
import { errorOf, useFakeVerify, VERIFY_APP, VERIFY_KEYS } from './fake-verify-api.ts';

const fake = useFakeVerify();
const { api } = fake;

const { applicationId, messageId } = VERIFY_KEYS;

afterEach(() => {
  smsVerifies.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  api.next.length = 0;
});

/** An Infobip verification connection to the fake, open. */
async function connected(extra: Partial<SmsVerifyInfobipOptions> = {}): Promise<SmsVerifyInfobip> {
  attachFetch();
  const verify = SmsVerifyInfobip.configure({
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
  test('[sms-t1082] a PIN is asked with POST /2fa/2/pin: App of the key, the application, the template and the number without +; the sender and ncNeeded when given; Basic of a user', async () => {
    const verify = await connected();
    const sent = await verify.sendCode({ to: '+44 7700 900123' });
    const [request] = api.requests().slice(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/2fa/2/pin');
    assert.equal(request.query.toString(), '');
    assert.equal(request.headers.authorization, VERIFY_APP);
    assert.match(request.headers['content-type'] ?? '', /^application\/json/);
    testMatch.same(request.body, { applicationId, messageId, to: '447700900123' });
    testMatch.same(sent, {
      verificationId: '9C817C6F8AF3D48F9FE5000000000001',
      to: '+447700900123',
      channel: 'sms',
      status: 'pending',
    });
    await verify.close();
    smsVerifies.$testReset();

    const user = await connected({
      apiKey: undefined,
      username: 'velo-user',
      password: 'velo-password',
      from: 'Velo',
      shouldLookUp: false,
    });
    await user.sendCode({ to: '+447700900123' });
    const [second] = api.requests().slice(-1);
    assert.equal(second?.path, '/2fa/2/pin');
    assert.equal(second.query.toString(), 'ncNeeded=false');
    assert.equal(
      second.headers.authorization,
      `Basic ${Buffer.from('velo-user:velo-password').toString('base64')}`,
    );
    testMatch.same(second.body, { applicationId, messageId, to: '447700900123', from: 'Velo' });
  });

  test('[sms-t1083] voice and email go to their own paths with their own templates; no email without its template, no locale', async () => {
    const verify = await connected({ from: 'Velo', shouldLookUp: true });
    assert.deepEqual(verify.channels, ['sms', 'voice']);
    const call = await verify.sendCode({ to: '+12025550142', channel: 'voice' });
    const [voice] = api.requests().slice(-1);
    assert.equal(voice?.path, '/2fa/2/pin/voice');
    // Neither the SMS sender nor ncNeeded belongs to a call; the SMS template reads it.
    assert.equal(voice.query.toString(), '');
    testMatch.same(voice.body, { applicationId, messageId, to: '12025550142' });
    assert.deepEqual([call.to, call.channel], ['+12025550142', 'voice']);
    const before = api.requests().length;
    for (const [field, request] of [
      ['channel', { to: 'rider@velo.example', channel: 'email' }],
      ['locale', { to: '+12025550142', locale: 'tr' }],
    ] as const) {
      const e = await testTool.rejectionOf(verify.sendCode(request));
      assert.ok(e instanceof SmsVerifyInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await verify.close();
    smsVerifies.$testReset();

    const full = await connected({
      voiceMessageId: 'VOICE5FE2BCD6CA716A2D780CB3F3390',
      emailMessageId: 'EMAIL5FE2BCD6CA716A2D780CB3F3390',
      emailFrom: 'Velo <no-reply@velo.example>',
    });
    assert.deepEqual(full.channels, ['sms', 'voice', 'email']);
    await full.sendCode({ to: '+12025550142', channel: 'voice' });
    testMatch.same(api.requests().at(-1)?.body, {
      applicationId,
      messageId: 'VOICE5FE2BCD6CA716A2D780CB3F3390',
      to: '12025550142',
    });
    const mail = await full.sendCode({ to: 'rider@velo.example', channel: 'email' });
    const [email] = api.requests().slice(-1);
    assert.equal(email?.path, '/2fa/2/pin/email');
    testMatch.same(email.body, {
      applicationId,
      messageId: 'EMAIL5FE2BCD6CA716A2D780CB3F3390',
      to: 'rider@velo.example',
      from: 'Velo <no-reply@velo.example>',
    });
    assert.deepEqual([mail.to, mail.channel], ['rider@velo.example', 'email']);
  });

  test('[sms-t1084] a PIN is verified with POST /2fa/2/pin/{pinId}/verify; verified approves; the id is one segment of the path', async () => {
    const verify = await connected();
    const { verificationId } = await verify.sendCode({ to: '+447700900123' });
    const code = fake.codeOf(verificationId);
    const checked = await verify.checkCode({ verificationId, code });
    const [request] = api.requests().slice(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, `/2fa/2/pin/${verificationId}/verify`);
    assert.equal(request.headers.authorization, VERIFY_APP);
    testMatch.same(request.body, { pin: code });
    testMatch.same(checked, { verificationId, status: 'approved', isApproved: true });
    await assert.rejects(
      verify.checkCode({ verificationId: 'a/b?c', code }),
      SmsVerifyNotFoundError,
    );
    assert.equal(api.requests().at(-1)?.path, '/2fa/2/pin/a%2Fb%3Fc/verify');
    // A dot segment never reaches the client.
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
  test('[sms-t1085] WRONG_PIN is pending while a try is left, failed with none; NO_MORE_PIN_ATTEMPTS failed, TTL_EXPIRED expired; none is an error', async () => {
    const verify = await connected();
    const { verificationId } = await verify.sendCode({ to: '+447700900123' });
    const code = fake.codeOf(verificationId);
    const wrong = { verificationId, code: wrongOf(code) };
    const pending = { verificationId, status: 'pending', isApproved: false };
    const failed = { verificationId, status: 'failed', isApproved: false };
    testMatch.same(await verify.checkCode(wrong), pending);
    testMatch.same(await verify.checkCode(wrong), pending);
    // The third wrong PIN leaves no try: attemptsRemaining is 0.
    testMatch.same(await verify.checkCode(wrong), failed);
    // NO_MORE_PIN_ATTEMPTS, also for the right PIN.
    testMatch.same(await verify.checkCode({ verificationId, code }), failed);

    const second = await verify.sendCode({ to: '+447700900123' });
    fake.expire(second.verificationId);
    testMatch.same(
      await verify.checkCode({
        verificationId: second.verificationId,
        code: fake.codeOf(second.verificationId),
      }),
      { verificationId: second.verificationId, status: 'expired', isApproved: false },
    );

    // A pinError the docs do not list is not approved either; an answer without `verified` is no answer.
    api.next.push({ status: 200, body: { verified: false, pinError: 'SOMETHING_NEW' } });
    testMatch.same(await verify.checkCode(wrong), failed);
    api.next.push({ status: 200, body: { pinId: verificationId } });
    const e = await testTool.rejectionOf(verify.checkCode(wrong));
    assert.ok(e instanceof SmsVerifyProviderError, String(e));
    testMatch.like(e.params, { connection: 'main', driver: 'infobip', op: 'check' });
    assert.equal(verify.isConnected, true);
  });

  test('[sms-t1086] an unknown PIN is not found; an error answer comes out as the class of its messageId, else of its status; a PIN that was not sent is rejected', async () => {
    const verify = await connected();
    const unknown = await testTool.rejectionOf(
      verify.checkCode({ verificationId: '0933F3BC087D2A617AC6DCB2EF5B8A61', code: '1598' }),
    );
    assert.ok(unknown instanceof SmsVerifyNotFoundError, String(unknown));
    testMatch.like(unknown.params, {
      connection: 'main',
      driver: 'infobip',
      op: 'check',
      reason: 'NOT_FOUND',
    });
    const sent = { pinId: '9C817C6F8AF3D48F9FE553282AFA2B67', to: '447700900123' };
    const cases: readonly (readonly [TestHttpReply, SmsVerifyErrorClass, string | undefined])[] = [
      [errorOf(401, 'UNAUTHORIZED'), SmsVerifyAuthenticationError, 'UNAUTHORIZED'],
      [errorOf(403, 'FORBIDDEN'), SmsVerifyAuthenticationError, 'FORBIDDEN'],
      [errorOf(400, 'BAD_REQUEST'), SmsVerifyRejectedError, 'BAD_REQUEST'],
      [errorOf(429, 'TOO_MANY_REQUESTS'), SmsVerifyQuotaError, 'TOO_MANY_REQUESTS'],
      [errorOf(500, 'GENERAL_ERROR'), SmsVerifyProviderError, 'GENERAL_ERROR'],
      [{ status: 429, body: {} }, SmsVerifyQuotaError, undefined],
      [{ status: 503, body: 'down (fake)' }, SmsVerifyUnavailableError, undefined],
      // The PIN was made, but the lookup found the number unreachable: nothing was sent.
      [
        {
          status: 200,
          body: {
            ...sent,
            ncStatus: 'NC_DESTINATION_NOT_REACHABLE',
            smsStatus: 'MESSAGE_NOT_SENT',
          },
        },
        SmsVerifyRejectedError,
        'NC_DESTINATION_NOT_REACHABLE',
      ],
      [
        { status: 200, body: { ...sent, smsStatus: 'MESSAGE_NOT_SENT' } },
        SmsVerifyRejectedError,
        'MESSAGE_NOT_SENT',
      ],
      // Sent, but without an id.
      [{ status: 200, body: { smsStatus: 'MESSAGE_SENT' } }, SmsVerifyProviderError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(verify.sendCode({ to: '+447700900123' }));
      const label = `${String(reply.status)} ${String(reason)}`;
      assert.ok(e instanceof cls, `${label}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, label);
      testMatch.like(e.params, { connection: 'main', driver: 'infobip', op: 'send' });
    }
  });
});

describe('the settings', () => {
  test('[sms-t1087] the config is read from SMS_VERIFY_INFOBIP_*', async () => {
    assert.equal(SMS_VERIFY_INFOBIP_CONFIG, 'leyyo.sms.infobip.SmsVerifyInfobipConfig');
    assert.equal(typeof SmsVerifyInfobipConfig, 'function');
    config.load({
      sources: [
        testTool.source({
          SMS_VERIFY_INFOBIP_BASE_URL: api.url(),
          SMS_VERIFY_INFOBIP_API_KEY: 'velo-key',
          SMS_VERIFY_INFOBIP_APPLICATION_ID: applicationId,
          SMS_VERIFY_INFOBIP_MESSAGE_ID: messageId,
          SMS_VERIFY_INFOBIP_EMAIL_MESSAGE_ID: 'EMAIL5FE2BCD6CA716A2D780CB3F3390',
          SMS_VERIFY_INFOBIP_FROM: 'Velo',
          SMS_VERIFY_INFOBIP_SHOULD_LOOK_UP: 'true',
          SMS_VERIFY_INFOBIP_CALL_TIMEOUT_MS: '2000',
        }),
      ],
    });
    attachFetch();
    const verify = SmsVerifyInfobip.configure(SMS_VERIFY_INFOBIP_CONFIG).attach();
    testMatch.like(verify.$leyyo.options(), {
      baseUrl: api.url(),
      apiKey: 'velo-key',
      applicationId,
      messageId,
      emailMessageId: 'EMAIL5FE2BCD6CA716A2D780CB3F3390',
      from: 'Velo',
      shouldLookUp: true,
      callTimeoutMs: 2000,
    });
    assert.deepEqual(verify.channels, ['sms', 'voice', 'email']);
    // Not eager: its first call opens it.
    assert.equal(verify.isConnected, false);
    await verify.connect();
    await verify.sendCode({ to: '+447700900123' });
    const [request] = api.requests().slice(-1);
    assert.equal(request?.headers.authorization, VERIFY_APP);
    assert.equal(request.query.toString(), 'ncNeeded=true');
    testMatch.same(request.body, { applicationId, messageId, to: '447700900123', from: 'Velo' });
  });

  test('[sms-t1088] a connection without its address, its credentials or its application and template, or with two credentials, does not open', async () => {
    attachFetch();
    const cases: readonly (readonly [string, Partial<SmsVerifyInfobipOptions>, string])[] = [
      ['no-url', { baseUrl: '' }, 'leyyo.sms.infobip.verify-missing-base-url'],
      ['no-key', { apiKey: undefined }, 'leyyo.sms.infobip.verify-missing-credentials'],
      [
        'no-password',
        { apiKey: undefined, username: 'velo-user' },
        'leyyo.sms.infobip.verify-missing-credentials',
      ],
      ['both', { username: 'velo-user' }, 'leyyo.sms.infobip.verify-two-credentials'],
      ['no-application', { applicationId: '' }, 'leyyo.sms.infobip.verify-missing-template'],
      ['no-template', { messageId: '' }, 'leyyo.sms.infobip.verify-missing-template'],
    ];
    const before = api.requests().length;
    for (const [name, extra, code] of cases) {
      const verify = SmsVerifyInfobip.named(name)
        .configure({ ...VERIFY_KEYS, baseUrl: api.url(), ...extra })
        .attach();
      assert.equal(await testTool.rejectionCodeOf(verify.connect()), code, name);
      assert.equal(verify.isConnected, false);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('transport policy (common-1660)', () => {
  test('[sms-t1089] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    const attach = (name: string, address: string, reason?: string): SmsVerifyInfobip =>
      SmsVerifyInfobip.named(name)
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
          kind: 'infobip',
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
