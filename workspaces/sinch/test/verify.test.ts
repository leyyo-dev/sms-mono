import { afterEach, describe, onTestFinished, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHash, createHmac } from 'node:crypto';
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
import {
  SMS_VERIFY_SINCH_BASE_URL,
  SMS_VERIFY_SINCH_CONFIG,
  SmsVerifySinch,
  SmsVerifySinchConfig,
  type SmsVerifySinchOptions,
} from '@leyyo/sms-sinch/verify';

// `sinch-application-signature.ts` is internal: its test runs on the sources only (see
// CONTRIBUTING.md).
const IS_DIST = process.env['LEYYO_TEST_MODE'] === 'dist';
import { attachFetch } from './fake-api.ts';
import {
  errorOf,
  isSigned,
  reportOf,
  useFakeVerifyApi,
  VERIFICATIONS,
  VERIFY_KEYS,
} from './fake-verify-api.ts';

const api = useFakeVerifyApi();
/** An id of the driver the fake never gave. */
const UNKNOWN = 'sms:999';
const JSON_TYPE = 'application/json; charset=UTF-8';

afterEach(() => {
  smsVerifies.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  api.wrong = 'error';
});

/** A Sinch Verification connection to the fake, open. */
async function connected(extra: Partial<SmsVerifySinchOptions> = {}): Promise<SmsVerifySinch> {
  attachFetch();
  const verify = SmsVerifySinch.configure({
    ...VERIFY_KEYS,
    baseUrl: api.url(),
    ...extra,
  }).attach();
  await verify.connect();
  return verify;
}

describe('the signature', () => {
  test.skipIf(IS_DIST)(
    '[sms-t1090] an application signed request is the HMAC-SHA256 of verb, body MD5, content type, x-timestamp and path, keyed with the decoded secret',
    async () => {
      const { sinchApplicationSignature } =
        await import('../src/verify/sinch-application-signature.ts');
      // The vector of Sinch's Node.js SDK for a request without a body.
      assert.equal(
        sinchApplicationSignature.authorizationOf({
          key: 'my-key-id',
          secret: Buffer.from('my-key-secret').toString('base64'),
          method: 'get',
          path: '/path/pathParamValue',
          contentType: 'application/json',
          body: new Uint8Array(),
          timestamp: '2023-11-22T09:10:11.999Z',
        }),
        'Application my-key-id:nsrLDvP6KVD/dAxb3IfAncdwjPFJVWSrseEFOcZge+A=',
      );
      // With a body, by the steps of Sinch's document.
      const body = '{"identity":{"type":"number","endpoint":"+447700900123"},"method":"sms"}';
      const md5 = createHash('md5').update(body, 'utf8').digest('base64');
      const toSign = `POST\n${md5}\n${JSON_TYPE}\nx-timestamp:2026-12-19T10:00:00.000Z\n${VERIFICATIONS}`;
      const signature = createHmac('sha256', Buffer.from('velo-secret'))
        .update(toSign)
        .digest('base64');
      assert.equal(
        sinchApplicationSignature.authorizationOf({
          ...{ key: 'velo-application', secret: VERIFY_KEYS.applicationSecret },
          method: 'POST',
          path: VERIFICATIONS,
          contentType: JSON_TYPE,
          body: Buffer.from(body),
          timestamp: '2026-12-19T10:00:00.000Z',
        }),
        `Application velo-application:${signature}`,
      );
      assert.equal(sinchApplicationSignature.isSecret(VERIFY_KEYS.applicationSecret), true);
      assert.equal(sinchApplicationSignature.isSecret('velo secret!'), false);
      assert.equal(sinchApplicationSignature.isSecret('abc'), false);
    },
  );
});

describe('the requests', () => {
  test('[sms-t1091] a verification starts with a signed JSON body of the identity and the method; the method and the id are the id', async () => {
    const before = api.requests().length;
    const verify = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    assert.deepEqual(verify.channels, ['sms', 'voice']);
    const sent = await verify.sendCode({ to: '+44 7700 900123', locale: 'es-ES' });
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, VERIFICATIONS);
    assert.equal(request.headers['content-type'], JSON_TYPE);
    assert.equal(request.headers['accept-language'], 'es-ES');
    assert.equal(request.headers['correlation-id'], undefined);
    assert.match(
      String(request.headers['x-timestamp']),
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,
    );
    assert.match(String(request.headers.authorization), /^Application velo-application:/);
    assert.equal(isSigned(request), true);
    testMatch.same(request.body, {
      identity: { type: 'number', endpoint: '+447700900123' },
      method: 'sms',
    });
    testMatch.same(sent, {
      verificationId: `sms:${String(1_087_000 + api.delivered)}`,
      to: '+447700900123',
      channel: 'sms',
      status: 'pending',
    });
    // A call is Sinch's `callout`; its language goes in the body, signed.
    const call = await verify.sendCode({ to: '+12025550142', channel: 'voice', locale: 'pt-BR' });
    const voice = api.requests().at(-1);
    assert.match(call.verificationId, /^callout:\d+$/);
    // (Node's fetch writes `*` when the driver gives no language.)
    assert.notEqual(voice?.headers['accept-language'], 'pt-BR');
    testMatch.same(voice?.body, {
      identity: { type: 'number', endpoint: '+12025550142' },
      method: 'callout',
      calloutOptions: { speech: { locale: 'pt-BR' } },
    });
    await verify.sendCode({ to: '+12025550142' });
    assert.notEqual(api.requests().at(-1)?.headers['accept-language'], 'es-ES');
    // An answer without an id is no verification; an id may come as a number.
    api.next.push({ status: 200, body: { method: 'sms' } }, { status: 200, body: { id: 42 } });
    await assert.rejects(verify.sendCode({ to: '+12025550142' }), SmsVerifyProviderError);
    assert.equal((await verify.sendCode({ to: '+12025550142' })).verificationId, 'sms:42');
  });

  test('[sms-t1092] a check puts the method and the code to the id, signed; Basic authentication and an e-mail template are options', async () => {
    const verify = await connected();
    const { verificationId } = await verify.sendCode({ to: '+12025550142', channel: 'voice' });
    const code = api.codeOf(verificationId);
    const checked = await verify.checkCode({ verificationId, code });
    testMatch.same(checked, { verificationId, status: 'approved', isApproved: true });
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'PUT');
    assert.equal(request.path, `${VERIFICATIONS}/id/${verificationId.slice('callout:'.length)}`);
    assert.equal(request.headers['content-type'], JSON_TYPE);
    assert.equal(isSigned(request), true);
    testMatch.same(request.body, { method: 'callout', callout: { code } });
    // An id is a part of the path, encoded.
    api.next.push(reportOf('a/b c', 'SUCCESSFUL'));
    await verify.checkCode({ verificationId: 'sms:a/b?c', code: '123456' });
    assert.equal(api.requests().at(-1)?.url, `${VERIFICATIONS}/id/a%2Fb%3Fc`);
    assert.equal(isSigned(api.requests().at(-1) as never), true);

    smsVerifies.$testReset();
    const basic = await connected({
      auth: 'basic',
      emailTemplate: 'verification_en-us',
      emailFrom: 'no-reply@velo.example',
    });
    assert.deepEqual(basic.channels, ['sms', 'voice', 'email']);
    const mail = await basic.sendCode({ to: 'rider@velo.example', channel: 'email' });
    const started = api.requests().at(-1);
    const credentials = `${VERIFY_KEYS.applicationKey}:${VERIFY_KEYS.applicationSecret}`;
    assert.equal(
      started?.headers.authorization,
      `Basic ${Buffer.from(credentials).toString('base64')}`,
    );
    assert.equal(started.headers['x-timestamp'], undefined);
    testMatch.same(started.body, {
      identity: { type: 'email', endpoint: 'rider@velo.example' },
      method: 'email',
      emailOptions: { templateName: 'verification_en-us', from: 'no-reply@velo.example' },
    });
    await basic.checkCode({
      verificationId: mail.verificationId,
      code: api.codeOf(mail.verificationId),
    });
    testMatch.same(api.requests().at(-1)?.body, {
      method: 'email',
      email: { code: api.codeOf(mail.verificationId) },
    });
    // The template decides the language of an e-mail; a call takes one in a signed request only.
    const before = api.requests().length;
    const refused: readonly Promise<unknown>[] = [
      basic.sendCode({ to: 'rider@velo.example', channel: 'email', locale: 'tr' }),
      basic.sendCode({ to: '+12025550142', channel: 'voice', locale: 'tr' }),
    ];
    for (const call of refused) {
      const e = await testTool.rejectionOf(call);
      assert.ok(e instanceof SmsVerifyInvalidError, String(e));
      assert.equal(e.params['field'], 'locale');
    }
    assert.equal(api.requests().length, before);
    await basic.sendCode({ to: '+12025550142', locale: 'tr' });
    assert.equal(api.requests().at(-1)?.headers['accept-language'], 'tr');
  });
});

describe('the statuses', () => {
  test('[sms-t1093] every status of a report is mapped; Expired is expired, another status a provider error', async () => {
    const verify = await connected();
    const statuses = [
      ['SUCCESSFUL', undefined, 'approved'],
      ['PENDING', undefined, 'pending'],
      ['FAIL', 'Expired', 'expired'],
      ['FAIL', 'SMS delivery failure', 'failed'],
      ['FAIL', undefined, 'failed'],
      ['DENIED', 'Denied by callback', 'failed'],
      ['DENIED', 'Fraud', 'failed'],
      ['ABORTED', undefined, 'failed'],
      ['ERROR', 'Network error or number unreachable', 'failed'],
      ['ERROR', 'Expired', 'expired'],
    ] as const;
    for (const [sinch, reason, status] of statuses) {
      api.next.push(reportOf('999', sinch, reason));
      testMatch.same(await verify.checkCode({ verificationId: UNKNOWN, code: '123456' }), {
        verificationId: UNKNOWN,
        status,
        isApproved: status === 'approved',
      });
    }
    api.next.push(reportOf('999', 'ON_HOLD'), { status: 200 });
    for (let index = 0; index < 2; index++) {
      await assert.rejects(
        verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
        SmsVerifyProviderError,
      );
    }
  });

  test('[sms-t1094] a wrong code never throws: after 40003 or FAIL with Invalid code the driver reads where the verification stands', async () => {
    const verify = await connected();
    for (const wrong of ['error', 'fail'] as const) {
      api.wrong = wrong;
      const { verificationId } = await verify.sendCode({ to: '+12025550142' });
      const own = verificationId.slice('sms:'.length);
      const before = api.requests().length;
      testMatch.same(await verify.checkCode({ verificationId, code: '000000' }), {
        verificationId,
        status: 'pending',
        isApproved: false,
      });
      // The report, then the status of the same id, signed without a body.
      const [report, status] = api.requests().slice(before);
      assert.deepEqual(
        [report?.method, status?.method, status?.path],
        ['PUT', 'GET', `${VERIFICATIONS}/id/${own}`],
      );
      assert.equal(status?.text, '');
      assert.equal(isSigned(status as never), true);
      // It still takes the right code.
      const code = api.codeOf(verificationId);
      assert.equal((await verify.checkCode({ verificationId, code })).status, 'approved');
      // Verified before: over for another code.
      await assert.rejects(
        verify.checkCode({ verificationId, code: '000000' }),
        SmsVerifyNotFoundError,
      );
      const other = await verify.sendCode({ to: '+12025550142' });
      const ends = [
        ['FAIL', 'Expired', 'expired'],
        ['FAIL', 'Invalid code', 'failed'],
        ['DENIED', 'Blocked', 'failed'],
        ['ABORTED', undefined, 'failed'],
        ['ERROR', 'Internal error', 'failed'],
      ] as const;
      for (const [sinch, reason, expected] of ends) {
        api.stand(other.verificationId, sinch, reason);
        testMatch.same(
          await verify.checkCode({ verificationId: other.verificationId, code: '000000' }),
          { verificationId: other.verificationId, status: expected, isApproved: false },
        );
      }
    }
  });

  test('[sms-t1095] an unknown verification is not found: 404, 40003 twice, an id that is not of the driver', async () => {
    const verify = await connected();
    const e = await testTool.rejectionOf(
      verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
    );
    assert.ok(e instanceof SmsVerifyNotFoundError, String(e));
    testMatch.like(e.params, {
      connection: 'main',
      driver: 'sinch',
      op: 'check',
      reason: '40400',
    });
    // "Invalid identity or code" for the report and for the status: never started.
    api.next.push(errorOf(400, 40003), errorOf(400, 40003));
    await assert.rejects(
      verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
      SmsVerifyNotFoundError,
    );
    // The report says 40003, the status 404.
    api.next.push(errorOf(400, 40003, true));
    await assert.rejects(
      verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
      SmsVerifyNotFoundError,
    );
    // Another failure of the status read comes out as its class.
    api.next.push(errorOf(400, 40003), errorOf(429, 42900));
    await assert.rejects(
      verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
      SmsVerifyQuotaError,
    );
    // An id without a method of the driver never reaches Sinch.
    const before = api.requests().length;
    for (const verificationId of ['1087001', 'whatsapp:1087001', 'sms:']) {
      await assert.rejects(
        verify.checkCode({ verificationId, code: '123456' }),
        SmsVerifyNotFoundError,
      );
    }
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[sms-t1096] the code of Sinch first, then the status; the code is the reason', async () => {
    const verify = await connected();
    const cases: readonly (readonly [number, number, SmsVerifyErrorClass])[] = [
      [402, 40200, SmsVerifyQuotaError],
      [403, 40300, SmsVerifyRejectedError],
      [403, 40303, SmsVerifyRejectedError],
      [503, 50301, SmsVerifyProviderError],
      // By the status alone.
      [400, 40001, SmsVerifyRejectedError],
      [400, 40003, SmsVerifyRejectedError],
      [401, 40100, SmsVerifyAuthenticationError],
      [401, 40101, SmsVerifyAuthenticationError],
      [401, 40102, SmsVerifyAuthenticationError],
      [401, 40104, SmsVerifyAuthenticationError],
      [401, 40107, SmsVerifyAuthenticationError],
      [403, 40399, SmsVerifyAuthenticationError],
      [409, 40900, SmsVerifyRejectedError],
      [422, 42200, SmsVerifyRejectedError],
      [422, 42201, SmsVerifyRejectedError],
      [429, 42900, SmsVerifyQuotaError],
      [429, 42901, SmsVerifyQuotaError],
      [500, 50000, SmsVerifyProviderError],
      [503, 50300, SmsVerifyUnavailableError],
      // A start names no verification: the address is wrong.
      [404, 40400, SmsVerifyProviderError],
    ];
    for (const [status, code, cls] of cases) {
      // Sinch writes the code as a number in its examples, as a string in its schema.
      api.next.push(errorOf(status, code, code % 2 === 1));
      const e = await testTool.rejectionOf(verify.sendCode({ to: '+12025550142' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
      testMatch.like(e.params, {
        connection: 'main',
        driver: 'sinch',
        op: 'send',
        reason: String(code),
      });
    }
    // A check maps the same way, but for 40003.
    api.next.push(errorOf(429, 42900));
    const e = await testTool.rejectionOf(
      verify.checkCode({ verificationId: UNKNOWN, code: '123456' }),
    );
    assert.ok(e instanceof SmsVerifyQuotaError, String(e));
    testMatch.like(e.params, { op: 'check', reason: '42900' });
    // An error without a body has no reason.
    api.next.push({ status: 500 });
    const bare = await testTool.rejectionOf(verify.sendCode({ to: '+12025550142' }));
    assert.ok(bare instanceof SmsVerifyProviderError, String(bare));
    assert.equal(bare.params['reason'], undefined);
  });
});

describe('the setup', () => {
  test('[sms-t1097] the config reads SMS_VERIFY_SINCH_*; missing credentials, a wrong auth, a secret that is not base64 and a long template stop the connect', async () => {
    onTestFinished(() => {
      config.$testReset();
    });
    attachFetch();
    const verify = SmsVerifySinch.configure(SMS_VERIFY_SINCH_CONFIG).attach();
    config.load({
      sources: [
        testTool.source({
          SMS_VERIFY_SINCH_APPLICATION_KEY: VERIFY_KEYS.applicationKey,
          SMS_VERIFY_SINCH_APPLICATION_SECRET: VERIFY_KEYS.applicationSecret,
          SMS_VERIFY_SINCH_AUTH: 'basic',
          SMS_VERIFY_SINCH_BASE_URL: api.url(),
          SMS_VERIFY_SINCH_EMAIL_TEMPLATE: 'verification_en-us',
          SMS_VERIFY_SINCH_EMAIL_FROM: 'no-reply@velo.example',
          SMS_VERIFY_SINCH_CALL_TIMEOUT_MS: '2000',
          SMS_VERIFY_SINCH_EAGER: 'true',
        }),
      ],
    });
    testMatch.like(config.get(SmsVerifySinchConfig), {
      applicationKey: VERIFY_KEYS.applicationKey,
      applicationSecret: VERIFY_KEYS.applicationSecret,
      auth: 'basic',
      baseUrl: api.url(),
      emailTemplate: 'verification_en-us',
      emailFrom: 'no-reply@velo.example',
      callTimeoutMs: 2000,
      eager: true,
    });
    assert.equal(verify.$leyyo.isEager(), true);
    await verify.connect();
    const { verificationId } = await verify.sendCode({ to: '+12025550142' });
    assert.match(verificationId, /^sms:\d+$/);
    assert.match(String(api.requests().at(-1)?.headers.authorization), /^Basic /);
    assert.equal(SMS_VERIFY_SINCH_BASE_URL, 'https://verification.api.sinch.com');
    const mistakes: readonly (readonly [string, Partial<SmsVerifySinchOptions>, string])[] = [
      ['key', { applicationKey: '' }, 'leyyo.sms.sinch.verify-missing-credentials'],
      ['secret', { applicationSecret: '' }, 'leyyo.sms.sinch.verify-missing-credentials'],
      ['auth', { auth: 'oauth' as never }, 'leyyo.sms.sinch.verify-invalid-auth'],
      ['plain', { applicationSecret: 'velo secret!' }, 'leyyo.sms.sinch.verify-invalid-secret'],
      [
        'template',
        { emailTemplate: 'v'.repeat(52) },
        'leyyo.sms.sinch.verify-invalid-email-template',
      ],
    ];
    for (const [name, extra, code] of mistakes) {
      const wrong = SmsVerifySinch.named(name)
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
    // Basic authentication takes the secret as it is.
    const basic = SmsVerifySinch.named('basic')
      .configure({ ...VERIFY_KEYS, applicationSecret: 'velo secret!', auth: 'basic' })
      .attach();
    await basic.connect();
  });

  test('[sms-t1098] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure or SMS_VERIFY_SINCH_INSECURE_REASON; loopback and https go as they are', () => {
    onTestFinished(() => {
      smsVerifies.$testReset();
      config.$testReset();
      transportPolicy.$testReset();
    });
    const attach = (name: string, baseUrl: string, insecure?: { reason: string }): void => {
      SmsVerifySinch.named(name)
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
      { kind: 'sinch', name: 'excepted', address: plain, tls: 'none' },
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
            SMS_VERIFY_SINCH_APPLICATION_KEY: VERIFY_KEYS.applicationKey,
            SMS_VERIFY_SINCH_APPLICATION_SECRET: VERIFY_KEYS.applicationSecret,
            SMS_VERIFY_SINCH_BASE_URL: plain,
            ...extra,
          }),
        ],
      });
    };
    load({});
    assert.equal(
      testTool.codeOf(() =>
        SmsVerifySinch.configure(SMS_VERIFY_SINCH_CONFIG).attach().$leyyo.options(),
      ),
      'leyyo.core.transport.refused',
    );
    load({ SMS_VERIFY_SINCH_INSECURE_REASON: 'a fake of the provider on a closed network' });
    SmsVerifySinch.configure(SMS_VERIFY_SINCH_CONFIG).attach().$leyyo.options();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'sinch', name: 'main', reason: 'a fake of the provider on a closed network' },
    ]);
  });
});
