import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, testResets } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsVerifyAuthenticationError,
  SmsVerifyChannelItems,
  SmsVerifyInvalidError,
  SmsVerifyNotFoundError,
  SmsVerifyProviderError,
  SmsVerifyQuotaError,
  SmsVerifyRejectedError,
  SmsVerifyStatusItems,
  SmsVerifyTimeoutError,
  SmsVerifyUnavailableError,
  smsVerifies,
  smsVerifyMetrics,
} from '@leyyo/sms/verify';
import { SmsVerifyMemory } from '@leyyo/sms/testing';
import { smsVerifySuite, type SmsVerifySuiteFailure } from '@leyyo/sms-testing';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

const texts = en as Record<string, Record<string, string> | undefined>;

afterEach(async () => {
  if (smsVerifies.find('suite') === undefined) {
    smsVerifies.$testReset();
  }
  smsVerifyMetrics.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

/** The errors a memory connection fails with, as a test of a caller would give them. */
const ERRORS: Readonly<Record<SmsVerifySuiteFailure, () => Error>> = {
  unavailable: () => new SmsVerifyUnavailableError({ connection: 'suite', driver: 'memory' }),
  authentication: () => new SmsVerifyAuthenticationError({ connection: 'suite', driver: 'memory' }),
  quota: () => new SmsVerifyQuotaError({ connection: 'suite', driver: 'memory' }),
  timeout: () => new SmsVerifyTimeoutError({ connection: 'suite', driver: 'memory' }),
  rejected: () => new SmsVerifyRejectedError({ connection: 'suite', driver: 'memory' }),
  'not-found': () => new SmsVerifyNotFoundError({ connection: 'suite', driver: 'memory' }),
  // Anything else of a library.
  provider: () => new Error('boom'),
};

/** An open memory connection. */
async function opened(
  options: Parameters<ReturnType<typeof SmsVerifyMemory.create>['configure']>[0] = {},
): Promise<SmsVerifyMemory> {
  const verify = SmsVerifyMemory.create().configure(options).attach();
  await verify.connect();
  return verify;
}

describe('the verification area', () => {
  test('[sms-t1055] the memory connection keeps the code, counts wrong tries and forgets an ended verification', async () => {
    const verify = await opened({ codeLength: 4, maxAttempts: 2 });
    const sent = await verify.sendCode({
      to: '+90 (555) 000-0001',
      channel: 'voice',
      locale: 'tr',
    });
    testMatch.same(sent, {
      verificationId: 'memory-1',
      to: '+905550000001',
      channel: 'voice',
      status: 'pending',
    });
    const code = verify.codeOf('memory-1') ?? '';
    assert.match(code, /^\d{4}$/);
    testMatch.like(verify.last, { to: '+905550000001', channel: 'voice', locale: 'tr' });
    const wrong = code === '0000' ? '1111' : '0000';
    testMatch.like(await verify.checkCode({ verificationId: 'memory-1', code: wrong }), {
      status: 'pending',
      isApproved: false,
    });
    // The second wrong code uses the tries up.
    testMatch.like(await verify.checkCode({ verificationId: 'memory-1', code: wrong }), {
      status: 'failed',
      isApproved: false,
    });
    // Over: the right code no longer finds it.
    await assert.rejects(
      verify.checkCode({ verificationId: 'memory-1', code }),
      SmsVerifyNotFoundError,
    );
    await assert.rejects(
      verify.checkCode({ verificationId: 'memory-9', code }),
      SmsVerifyNotFoundError,
    );
  });

  test('[sms-t1056] a code checked after its time is expired; an e-mail owner goes through the email channel', async () => {
    const verify = await opened({ ttlMs: 1000 });
    let now = 1_000_000;
    verify.$testClock(() => now);
    const { verificationId, to, channel } = await verify.sendCode({
      to: 'rider@velo.example',
      channel: 'email',
    });
    assert.deepEqual([to, channel], ['rider@velo.example', 'email']);
    now += 1000;
    testMatch.same(
      await verify.checkCode({ verificationId, code: verify.codeOf(verificationId) ?? '' }),
      { verificationId, status: 'expired', isApproved: false },
    );
    // A number is no owner of the email channel, an address none of sms.
    for (const request of [
      { to: '+905550000001', channel: 'email' as const },
      { to: 'rider@velo.example' },
    ]) {
      const e = await testTool.rejectionOf(verify.sendCode(request));
      assert.ok(e instanceof SmsVerifyInvalidError);
      assert.equal(e.params['field'], 'to');
    }
  });

  test('[sms-t1057] a channel the driver does not list is refused before the call', async () => {
    const verify = await opened({ channels: ['sms'] });
    assert.deepEqual(verify.channels, ['sms']);
    const e = await testTool.rejectionOf(
      verify.sendCode({ to: '+905550000001', channel: 'voice' }),
    );
    assert.ok(e instanceof SmsVerifyInvalidError);
    testMatch.like(e.params, { field: 'channel', connection: 'main', driver: 'memory' });
    assert.equal(verify.sent.length, 0);
  });

  test('[sms-t1058] a call that outlasts callTimeoutMs fails as a timeout; another error of a library is a provider error', async () => {
    const verify = await opened({ callTimeoutMs: 20 });
    // An error that never settles in time: the open connection hangs.
    verify.$testDrop(undefined);
    const hang = verify as unknown as { start: () => Promise<never> };
    const original = hang.start;
    hang.start = () => new Promise<never>(() => undefined);
    const e = await testTool.rejectionOf(verify.sendCode({ to: '+905550000001' }));
    hang.start = original;
    assert.ok(e instanceof SmsVerifyTimeoutError, String(e));
    testMatch.like(e.params, { connection: 'main', driver: 'memory', op: 'send' });
    verify.failNext(new Error('boom'));
    const other = await testTool.rejectionOf(verify.sendCode({ to: '+905550000001' }));
    assert.ok(other instanceof SmsVerifyProviderError, String(other));
  });

  test('[sms-t1059] calls are counted by operation and outcome, checks by the status they found', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    const verify = await opened();
    const { verificationId } = await verify.sendCode({ to: '+905550000001' });
    await verify.checkCode({ verificationId, code: verify.codeOf(verificationId) ?? '' });
    verify.failNext(new SmsVerifyQuotaError({ connection: 'main', driver: 'memory' }));
    await assert.rejects(verify.sendCode({ to: '+905550000001' }), SmsVerifyQuotaError);
    await assert.rejects(verify.sendCode({ to: 'x' }), SmsVerifyInvalidError);
    const counted = (name: string): string[] =>
      [...infra.metrics.values()]
        .filter((m) => m.spec.name === name)
        .flatMap((m) => m.calls.map((c) => Object.values(c.labels).join('/')))
        .sort();
    assert.deepEqual(counted('smsverify_calls_total'), [
      'main/check/ok',
      'main/send/invalid',
      'main/send/ok',
      'main/send/quota',
    ]);
    assert.deepEqual(counted('smsverify_checks_total'), ['main/approved']);
    assert.equal(counted('smsverify_call_duration_seconds').length, 4);
  });

  test('[sms-t1060] every error class and literal value of the area has an en text; each class answers its status', () => {
    const errors = texts['leyyo.sms.error'] ?? {};
    const statuses: [number | undefined, { params: Record<string, unknown> }][] = [
      [503, new SmsVerifyUnavailableError()],
      [undefined, new SmsVerifyAuthenticationError()],
      [429, new SmsVerifyQuotaError()],
      [504, new SmsVerifyTimeoutError()],
      [422, new SmsVerifyRejectedError()],
      [404, new SmsVerifyNotFoundError()],
      [400, new SmsVerifyInvalidError()],
      [502, new SmsVerifyProviderError()],
    ];
    for (const [status, e] of statuses) {
      assert.equal(e.params['$status'], status, e.constructor.name);
      assert.equal(typeof errors[e.constructor.name], 'string', e.constructor.name);
    }
    for (const [fqn, items] of [
      ['leyyo.sms.SmsVerifyChannel', SmsVerifyChannelItems],
      ['leyyo.sms.SmsVerifyStatus', SmsVerifyStatusItems],
    ] as const) {
      testMatch.same(Object.keys(texts[fqn] ?? {}).sort(), [...items].sort());
    }
  });
});

// The shared behaviour of the verification drivers, through the memory connection.
smsVerifySuite(11, async () => {
  const verify = SmsVerifyMemory.create('suite')
    .configure({ channels: ['sms', 'voice'] })
    .attach();
  await verify.connect();
  return {
    verify,
    codeOf: (id) => verify.codeOf(id) ?? '',
    failNext: (failure) => {
      verify.failNext(ERRORS[failure]());
      return true;
    },
    calls: () => verify.sent.length,
    dispose: () => {
      smsVerifies.$testReset();
      return Promise.resolve();
    },
  };
});
