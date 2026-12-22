import { afterEach, describe, onTestFinished, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, provider, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsVerifyAuthenticationError,
  SmsVerifyNotFoundError,
  SmsVerifyProviderError,
  SmsVerifyQuotaError,
  SmsVerifyRejectedError,
  SmsVerifyUnavailableError,
  smsVerifies,
  type SmsVerifyErrorClass,
} from '@leyyo/sms/verify';
import {
  SMS_VERIFY_TWILIO_BASE_URL,
  SMS_VERIFY_TWILIO_CONFIG,
  SmsVerifyTwilio,
  SmsVerifyTwilioConfig,
  type SmsVerifyTwilioOptions,
} from '@leyyo/sms-twilio/verify';
import { attachFetch } from './fake-api.ts';
import { useFakeVerifyApi, verificationOf, VERIFY_KEYS } from './fake-verify-api.ts';
import { errorOf, formOf, KEYS } from './twilio-api.ts';

const api = useFakeVerifyApi();
const SERVICE = `/v2/Services/${VERIFY_KEYS.serviceSid}`;
/** A Verification SID the fake never gave. */
const UNKNOWN = `VE${'f'.repeat(32)}`;

afterEach(() => {
  smsVerifies.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Twilio Verify connection to the fake, open. */
async function connected(extra: Partial<SmsVerifyTwilioOptions> = {}): Promise<SmsVerifyTwilio> {
  attachFetch();
  const verify = SmsVerifyTwilio.configure({
    ...VERIFY_KEYS,
    baseUrl: api.url(),
    ...extra,
  }).attach();
  await verify.connect();
  return verify;
}

describe('the requests', () => {
  test('[sms-t1066] a verification starts with a form of To, Channel and Locale, Basic of the API key; the SID is the id', async () => {
    const before = api.requests().length;
    const verify = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    assert.deepEqual(verify.channels, ['sms', 'voice', 'email']);
    const sent = await verify.sendCode({ to: '+44 7700 900123' });
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, `${SERVICE}/Verifications`);
    const basic = Buffer.from(`${VERIFY_KEYS.apiKeySid}:${VERIFY_KEYS.apiKeySecret}`).toString(
      'base64',
    );
    assert.equal(request.headers.authorization, `Basic ${basic}`);
    assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(formOf(request), { To: '+447700900123', Channel: 'sms' });
    testMatch.same(sent, {
      verificationId: `VE${String(api.delivered).padStart(32, '0')}`,
      to: '+447700900123',
      channel: 'sms',
      status: 'pending',
    });
    // A call is Twilio's `call`; an e-mail address goes as it is.
    await verify.sendCode({ to: '+12025550142', channel: 'voice', locale: 'pt-BR' });
    testMatch.same(api.lastForm(), { To: '+12025550142', Channel: 'call', Locale: 'pt-BR' });
    await verify.sendCode({ to: 'rider@velo.example', channel: 'email' });
    testMatch.same(api.lastForm(), { To: 'rider@velo.example', Channel: 'email' });
    // An answer without a sid is no verification.
    api.next.push({ status: 201, body: { status: 'pending' } });
    await assert.rejects(verify.sendCode({ to: '+12025550142' }), SmsVerifyProviderError);
  });

  test('[sms-t1067] the account with its Auth Token authenticates without an API key; a check posts VerificationSid and Code', async () => {
    const verify = await connected({
      apiKeySid: undefined,
      apiKeySecret: undefined,
      accountSid: KEYS.accountSid,
      authToken: KEYS.authToken,
    });
    const { verificationId } = await verify.sendCode({ to: '+12025550142' });
    const checked = await verify.checkCode({ verificationId, code: api.codeOf(verificationId) });
    testMatch.same(checked, { verificationId, status: 'approved', isApproved: true });
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, `${SERVICE}/VerificationCheck`);
    const basic = Buffer.from(`${KEYS.accountSid}:${KEYS.authToken}`).toString('base64');
    assert.equal(request.headers.authorization, `Basic ${basic}`);
    testMatch.same(formOf(request), {
      VerificationSid: verificationId,
      Code: String(100_000 + api.delivered - 1),
    });
  });
});

describe('the statuses', () => {
  test('[sms-t1068] every status Twilio lists is mapped; deleted is a verification it forgot, another one a provider error', async () => {
    const verify = await connected();
    const statuses = [
      ['pending', 'pending'],
      ['approved', 'approved'],
      ['expired', 'expired'],
      ['canceled', 'failed'],
      ['max_attempts_reached', 'failed'],
      ['failed', 'failed'],
    ] as const;
    for (const [twilio, status] of statuses) {
      api.next.push({ ...verificationOf(UNKNOWN, twilio), status: 200 });
      testMatch.same(await verify.checkCode({ verificationId: UNKNOWN, code: '123456' }), {
        verificationId: UNKNOWN,
        status,
        isApproved: status === 'approved',
      });
    }
    api.next.push({ ...verificationOf(UNKNOWN, 'deleted'), status: 200 });
    await assert.rejects(
      verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
      SmsVerifyNotFoundError,
    );
    api.next.push({ ...verificationOf(UNKNOWN, 'on-hold'), status: 200 }, { status: 200 });
    for (let index = 0; index < 2; index++) {
      await assert.rejects(
        verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
        SmsVerifyProviderError,
      );
    }
  });

  test('[sms-t1069] a wrong code stays pending, the check after the fifth is failed (60202); an approved, unknown or foreign id is not found', async () => {
    const verify = await connected();
    const { verificationId } = await verify.sendCode({ to: '+12025550142' });
    for (let index = 0; index < 5; index++) {
      testMatch.same(await verify.checkCode({ verificationId, code: '000000' }), {
        verificationId,
        status: 'pending',
        isApproved: false,
      });
    }
    // The right code no longer counts: the checks are used up.
    testMatch.same(await verify.checkCode({ verificationId, code: api.codeOf(verificationId) }), {
      verificationId,
      status: 'failed',
      isApproved: false,
    });
    const other = await verify.sendCode({ to: '+12025550142' });
    const code = api.codeOf(other.verificationId);
    assert.equal(
      (await verify.checkCode({ verificationId: other.verificationId, code })).status,
      'approved',
    );
    // Twilio forgot it once it was approved: 404 with 20404.
    const again = await testTool.rejectionOf(
      verify.checkCode({ verificationId: other.verificationId, code }),
    );
    assert.ok(again instanceof SmsVerifyNotFoundError, String(again));
    testMatch.like(again.params, {
      connection: 'main',
      driver: 'twilio',
      op: 'check',
      reason: '20404',
    });
    await assert.rejects(
      verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
      SmsVerifyNotFoundError,
    );
    // An id that is no Verification SID never reaches Twilio.
    const before = api.requests().length;
    await assert.rejects(
      verify.checkCode({ verificationId: 'memory-1', code: '123456' }),
      SmsVerifyNotFoundError,
    );
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[sms-t1070] the code of Twilio first, then the status; the code is the reason', async () => {
    const verify = await connected();
    const cases: readonly (readonly [number, number, SmsVerifyErrorClass])[] = [
      [401, 20003, SmsVerifyAuthenticationError],
      [403, 20005, SmsVerifyAuthenticationError],
      [429, 20429, SmsVerifyQuotaError],
      [429, 60202, SmsVerifyQuotaError],
      [429, 60203, SmsVerifyQuotaError],
      [429, 60212, SmsVerifyQuotaError],
      [400, 60245, SmsVerifyQuotaError],
      [403, 60204, SmsVerifyRejectedError],
      [403, 60205, SmsVerifyRejectedError],
      [403, 60238, SmsVerifyRejectedError],
      [403, 60410, SmsVerifyRejectedError],
      [403, 60413, SmsVerifyRejectedError],
      // By the status alone.
      [400, 60200, SmsVerifyRejectedError],
      [400, 60223, SmsVerifyRejectedError],
      [403, 60999, SmsVerifyAuthenticationError],
      [500, 20500, SmsVerifyProviderError],
      [503, 20503, SmsVerifyUnavailableError],
      // The Service of the address is unknown: no verification is missing.
      [404, 20404, SmsVerifyAuthenticationError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(verify.sendCode({ to: '+12025550142' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
      testMatch.like(e.params, {
        connection: 'main',
        driver: 'twilio',
        op: 'send',
        reason: String(code),
      });
    }
    // A check maps the same way, but for 60202.
    api.next.push(errorOf(429, 20429));
    const e = await testTool.rejectionOf(
      verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
    );
    assert.ok(e instanceof SmsVerifyQuotaError, String(e));
    testMatch.like(e.params, { op: 'check', reason: '20429' });
  });

  test('[sms-t1071] ping reads the Verify Service; a refused key fails it', async () => {
    const verify = await connected();
    await verify.ping();
    const request = api.requests().at(-1);
    assert.deepEqual([request?.method, request?.path], ['GET', SERVICE]);
    api.next.push(errorOf(401, 20003));
    await assert.rejects(verify.ping(), SmsVerifyAuthenticationError);
  });
});

describe('the setup', () => {
  test('[sms-t1072] the config reads SMS_VERIFY_TWILIO_*; a wrong Service SID and missing credentials stop the connect', async () => {
    onTestFinished(() => {
      config.$testReset();
    });
    attachFetch();
    const verify = SmsVerifyTwilio.configure(SMS_VERIFY_TWILIO_CONFIG).attach();
    config.load({
      sources: [
        testTool.source({
          SMS_VERIFY_TWILIO_SERVICE_SID: VERIFY_KEYS.serviceSid,
          SMS_VERIFY_TWILIO_ACCOUNT_SID: KEYS.accountSid,
          SMS_VERIFY_TWILIO_AUTH_TOKEN: KEYS.authToken,
          SMS_VERIFY_TWILIO_BASE_URL: api.url(),
          SMS_VERIFY_TWILIO_CALL_TIMEOUT_MS: '2000',
          SMS_VERIFY_TWILIO_EAGER: 'true',
        }),
      ],
    });
    testMatch.like(config.get(SmsVerifyTwilioConfig), {
      serviceSid: VERIFY_KEYS.serviceSid,
      accountSid: KEYS.accountSid,
      authToken: KEYS.authToken,
      apiKeySid: undefined,
      baseUrl: api.url(),
      callTimeoutMs: 2000,
      eager: true,
    });
    assert.equal(verify.$leyyo.isEager(), true);
    await verify.connect();
    const { verificationId } = await verify.sendCode({ to: '+12025550142' });
    assert.match(verificationId, /^VE\d{32}$/);
    assert.equal(SMS_VERIFY_TWILIO_BASE_URL, 'https://verify.twilio.com');
    const mistakes: readonly (readonly [string, Partial<SmsVerifyTwilioOptions>, string])[] = [
      ['service', { serviceSid: 'velo' }, 'leyyo.sms.twilio.verify-invalid-service'],
      ['secret', { apiKeySecret: undefined }, 'leyyo.sms.twilio.verify-missing-credentials'],
      [
        'account',
        { apiKeySid: undefined, apiKeySecret: undefined, authToken: 't' },
        'leyyo.sms.twilio.verify-missing-credentials',
      ],
    ];
    for (const [name, extra, code] of mistakes) {
      const wrong = SmsVerifyTwilio.named(name)
        .configure({ ...VERIFY_KEYS, baseUrl: api.url(), ...extra })
        .attach();
      const e = await testTool.rejectionOf(wrong.connect());
      assert.equal(
        testTool.codeOf(() => {
          throw e;
        }),
        code,
        name,
      );
    }
  });

  test('[sms-t1073] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure or SMS_VERIFY_TWILIO_INSECURE_REASON; loopback and https go as they are', () => {
    onTestFinished(() => {
      smsVerifies.$testReset();
      config.$testReset();
      transportPolicy.$testReset();
    });
    const attach = (name: string, baseUrl: string, insecure?: { reason: string }): void => {
      SmsVerifyTwilio.named(name)
        .configure({ ...VERIFY_KEYS, baseUrl, insecure })
        .attach();
    };
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    const plain = 'http://api.vendor.example';
    assert.equal(
      testTool.codeOf(() => {
        attach('plain', plain);
      }),
      'leyyo.core.transport.refused',
    );
    assert.equal(
      testTool.codeOf(() => {
        attach('blank', plain, { reason: '' });
      }),
      'leyyo.core.transport.no-reason',
    );
    attach('excepted', plain, { reason: 'a fake of the provider on a closed network' });
    attach('local', 'http://127.0.0.1:9');
    attach('secure', 'https://api.vendor.example');
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'twilio', name: 'excepted', address: plain, tls: 'none' },
    ]);
    assert.equal(transportPolicy.exceptions().length, 1);
    // The same through the config, read at start.
    const load = (extra: Record<string, string>): void => {
      config.$testReset();
      smsVerifies.$testReset();
      transportPolicy.$testReset();
      config.load({
        sources: [
          testTool.source({
            DEPLOY_ENV: 'production',
            SMS_VERIFY_TWILIO_SERVICE_SID: VERIFY_KEYS.serviceSid,
            SMS_VERIFY_TWILIO_API_KEY_SID: VERIFY_KEYS.apiKeySid,
            SMS_VERIFY_TWILIO_API_KEY_SECRET: VERIFY_KEYS.apiKeySecret,
            SMS_VERIFY_TWILIO_BASE_URL: plain,
            ...extra,
          }),
        ],
      });
    };
    load({});
    assert.equal(
      testTool.codeOf(() =>
        SmsVerifyTwilio.configure(SMS_VERIFY_TWILIO_CONFIG).attach().$leyyo.options(),
      ),
      'leyyo.core.transport.refused',
    );
    load({ SMS_VERIFY_TWILIO_INSECURE_REASON: 'a fake of the provider on a closed network' });
    SmsVerifyTwilio.configure(SMS_VERIFY_TWILIO_CONFIG).attach().$leyyo.options();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'twilio', name: 'main', reason: 'a fake of the provider on a closed network' },
    ]);
  });
});
