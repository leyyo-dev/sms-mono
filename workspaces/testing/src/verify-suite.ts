import { afterAll, beforeAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import {
  SmsVerifyAuthenticationError,
  SmsVerifyInvalidError,
  SmsVerifyNotFoundError,
  SmsVerifyProviderError,
  SmsVerifyQuotaError,
  SmsVerifyRejectedError,
  SmsVerifyTimeoutError,
  SmsVerifyUnavailableError,
  SmsVerifyChannelItems,
  type SmsVerifyBase,
  type SmsVerifyErrorClass,
} from '@leyyo/sms/verify';

/** A failure the suite asks a driver to fake, by the error class it must come out as. */
export type SmsVerifySuiteFailure =
  'unavailable' | 'authentication' | 'quota' | 'timeout' | 'rejected' | 'not-found' | 'provider';

/** A connected verification connection for the suite, with what the suite may do with it. */
export interface SmsVerifySuiteTarget {
  /** The connection, open. The suite closes it at the end. */
  readonly verify: SmsVerifyBase;
  /** The number the suite verifies, in E.164; a fictional one (`+44 7700 900123`) by default. */
  readonly to?: string;
  /**
   * The code of a verification the suite started, as its owner would read it: the fake of the
   * provider knows it.
   */
  readonly codeOf: (verificationId: string) => string;
  /**
   * Makes the next call fail with the error the driver's library gives for `failure`; it answers
   * `false` for a failure the driver cannot fake, which the suite then skips.
   */
  readonly failNext?: (failure: SmsVerifySuiteFailure) => boolean | undefined;
  /** How many calls the driver made to its provider so far. */
  readonly calls?: () => number;
  /** Removes what the suite left behind, after the connection was closed. */
  readonly dispose?: () => Promise<void>;
}

/** Opens a connection for the suite. */
export type SmsVerifySuiteFactory = () => Promise<SmsVerifySuiteTarget>;

/** The error class each failure must come out as. */
const FAILURES: readonly (readonly [SmsVerifySuiteFailure, SmsVerifyErrorClass])[] = [
  ['authentication', SmsVerifyAuthenticationError],
  ['quota', SmsVerifyQuotaError],
  ['timeout', SmsVerifyTimeoutError],
  ['rejected', SmsVerifyRejectedError],
  ['not-found', SmsVerifyNotFoundError],
  ['provider', SmsVerifyProviderError],
  ['unavailable', SmsVerifyUnavailableError],
];

/** Ofcom's number for drama, never assigned. */
const TO = '+44 7700 900123';

/** A code no fake gives: the suite's wrong code. */
const wrongOf = (code: string): string => (code === '000000' ? '111111' : '000000');

/**
 * The behaviour every verification driver must have:
 * `smsVerifySuite(1, async () => ({ verify, codeOf }))`. It starts a verification and checks a
 * wrong and the right code; refuses an invalid request before the driver; maps the library's
 * errors (with `failNext`); and fails a call after `close`.
 */
export function smsVerifySuite(_file: number, create: SmsVerifySuiteFactory): void {
  let target: SmsVerifySuiteTarget | undefined;

  /** The target, once `beforeAll` opened it. */
  const opened = (): SmsVerifySuiteTarget => {
    assert.ok(target !== undefined, 'the factory of smsVerifySuite gave no connection');
    return target;
  };

  beforeAll(async () => {
    target = await create();
  });

  afterAll(async () => {
    if (target === undefined) {
      return;
    }
    await target.verify.close();
    await target.dispose?.();
  });

  describe(`verification`, () => {
    test(`[sms-t1050] sends a code and answers the pending verification, the number in E.164`, async () => {
      const { verify, to = TO } = opened();
      const sent = await verify.sendCode({ to });
      assert.equal(typeof sent.verificationId, 'string');
      assert.notEqual(sent.verificationId, '');
      assert.deepEqual(
        { to: sent.to, channel: sent.channel, status: sent.status },
        { to: to.replace(/[\s\-.()]/g, ''), channel: 'sms', status: 'pending' },
      );
    });

    test(`[sms-t1051] a wrong code is an answer, not an error; the right code approves`, async () => {
      const { verify, to = TO, codeOf } = opened();
      const { verificationId } = await verify.sendCode({ to });
      const code = codeOf(verificationId);
      const wrong = await verify.checkCode({ verificationId, code: wrongOf(code) });
      assert.deepEqual(
        { isApproved: wrong.isApproved, verificationId: wrong.verificationId },
        { isApproved: false, verificationId },
      );
      assert.notEqual(wrong.status, 'approved');
      const right = await verify.checkCode({ verificationId, code: ` ${code} ` });
      assert.deepEqual(right, { verificationId, status: 'approved', isApproved: true });
    });
  });

  describe(`invalid requests`, () => {
    test(`[sms-t1052] refuses an invalid request before the driver`, async () => {
      const { verify, to = TO, calls } = opened();
      const before = calls?.();
      const other = SmsVerifyChannelItems.find((c) => !verify.channels.includes(c));
      const sends: readonly (readonly [string, Promise<unknown>])[] = [
        ['to', verify.sendCode({ to: 'not-a-number' })],
        ['to', verify.sendCode({ to: '05321234567' })],
        ['to', verify.sendCode({ to: 'user@velo.example' })],
        ['locale', verify.sendCode({ to, locale: 'tr_TR!' })],
        ...(other === undefined
          ? []
          : [['channel', verify.sendCode({ to, channel: other })] as const]),
        ['verification-id', verify.checkCode({ verificationId: ' ', code: '123456' })],
        ['verification-id', verify.checkCode({ verificationId: 'a\nb', code: '123456' })],
        ['code', verify.checkCode({ verificationId: 'v-1', code: '' })],
        ['code', verify.checkCode({ verificationId: 'v-1', code: '12 34' })],
      ];
      for (const [field, call] of sends) {
        const e = await testTool.rejectionOf(call);
        assert.ok(e instanceof SmsVerifyInvalidError, `${field}: ${String(e)}`);
        assert.equal(e.params['field'], field);
      }
      assert.equal(calls?.(), before);
    });
  });

  describe(`errors`, () => {
    test(`[sms-t1053] every failure of the library comes out as its class`, async () => {
      const { verify, to = TO, failNext } = opened();
      const failures = failNext === undefined ? [] : FAILURES;
      for (const [failure, cls] of failures) {
        if (failNext?.(failure) === false) {
          continue;
        }
        const e = await testTool.rejectionOf(
          failure === 'not-found'
            ? verify.checkCode({ verificationId: 'unknown-1', code: '123456' })
            : verify.sendCode({ to }),
        );
        assert.ok(e instanceof cls, `${failure}: ${String(e)}`);
        assert.equal(e.params['connection'], verify.name);
        assert.equal(e.params['driver'], verify.tech);
      }
      assert.equal(verify.isConnected, true);
    });
  });

  describe(`closed`, () => {
    test(`[sms-t1054] a call after close fails as unavailable`, async () => {
      const { verify, to = TO } = opened();
      await verify.close();
      assert.equal(verify.isConnected, false);
      await assert.rejects(verify.sendCode({ to }), SmsVerifyUnavailableError);
      await assert.rejects(
        verify.checkCode({ verificationId: 'v-1', code: '123456' }),
        SmsVerifyUnavailableError,
      );
    });
  });
}
