import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { BaseError, errorTexts, ServiceUnavailableError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsReportSignatureError,
  SmsTimeoutError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
  type SmsMessage,
  type SmsRecipientOutcomes,
} from '@leyyo/sms';
import { SmsUncertainSendError } from '@leyyo/sms/delayed';
import {
  SmsVerifyAuthenticationError,
  SmsVerifyInvalidError,
  SmsVerifyNotFoundError,
  SmsVerifyProviderError,
  SmsVerifyQuotaError,
  SmsVerifyRejectedError,
  SmsVerifyTimeoutError,
  SmsVerifyUnavailableError,
} from '@leyyo/sms/verify';
import { FakeSms, fakeLibraryError } from './fake.ts';

afterEach(() => {
  vi.useRealTimers();
  smses.$testReset();
});

const MESSAGE: SmsMessage = {
  from: 'Velo',
  to: '+1 202 555 0142',
  text: 'Your bike waits at the branch.',
};

describe('errors of the library', () => {
  test('[sms-t86] statuses and socket codes come out as the classes, the original as the cause', async () => {
    const sms = FakeSms.create().configure({}).attach();
    await sms.connect();
    const cases: [{ status?: number; code?: string }, SmsErrorClass][] = [
      [{ status: 400 }, SmsRejectedError],
      [{ status: 401 }, SmsAuthenticationError],
      [{ status: 403 }, SmsAuthenticationError],
      [{ status: 409 }, SmsRejectedError],
      [{ status: 422 }, SmsRejectedError],
      [{ status: 429 }, SmsQuotaError],
      [{ status: 500 }, SmsProviderError],
      [{ status: 503 }, SmsUnavailableError],
      [{ status: 504 }, SmsTimeoutError],
      [{ code: 'ECONNREFUSED' }, SmsUnavailableError],
      [{}, SmsProviderError],
    ];
    for (const [given, cls] of cases) {
      const cause = fakeLibraryError(given);
      sms.native.next = cause;
      const e = await testTool.rejectionOf(sms.send(MESSAGE));
      assert.ok(e instanceof cls, JSON.stringify(given));
      testMatch.like(e.params, { connection: 'main', driver: 'fake', op: 'send' });
      assert.equal(e.$causes[0], cause);
    }
  });

  test('[sms-t87] an error of the platform comes out as it is', async () => {
    const sms = FakeSms.create().configure({}).attach();
    await sms.connect();
    const own = new SmsQuotaError({ connection: 'main', op: 'send' });
    sms.native.next = own;
    assert.equal(await testTool.rejectionOf(sms.send(MESSAGE)), own);
  });

  test('[sms-t88] another error of the platform goes through the driver; unmapped, it comes out as it is', async () => {
    const sms = FakeSms.create().configure({}).attach();
    await sms.connect();
    // An error of HttpClient of @leyyo/http is an error of the platform with the status.
    const mapped = Object.assign(new ServiceUnavailableError(), { status: 503 });
    sms.native.next = mapped;
    const e = await testTool.rejectionOf(sms.send(MESSAGE));
    assert.ok(e instanceof SmsUnavailableError);
    assert.equal(e.$causes[0], mapped);
    const unmapped = new ServiceUnavailableError();
    sms.native.next = unmapped;
    assert.equal(await testTool.rejectionOf(sms.send(MESSAGE)), unmapped);
  });

  test('[sms-t1113] a refused message answers a caller with no connection or driver, while the service reads them', async () => {
    const sms = FakeSms.create().configure({}).attach();
    await sms.connect();
    sms.native.next = fakeLibraryError({ status: 422 });
    const e = await testTool.rejectionOf(sms.send(MESSAGE));
    assert.ok(e instanceof SmsRejectedError, String(e));
    testMatch.like(e.params, { connection: 'main', driver: 'fake', op: 'send' });
    assert.ok(e.message.includes('main'), e.message);
    const json = e.toPublicJSON();
    // The counts of the recipients stay: the caller acts on them.
    assert.deepEqual(json.params, {
      op: 'send',
      recipients: { accepted: 0, refused: 1, unknown: 0, unsent: 0 },
    });
    assert.equal(json.message, 'SMS connection was refused the message by the provider (send)');
    assert.equal(errorTexts.localize(e), json.message);
  });

  test('[sms-t1114] every error class of the package keeps the connection and the driver out of an answer', () => {
    const kept = { op: 'send', field: 'text', reason: 'signature' };
    const params = { connection: 'main', driver: 'fake', ...kept };
    for (const cls of [
      SmsAuthenticationError,
      SmsInvalidError,
      SmsInvalidNumberError,
      SmsProviderError,
      SmsQuotaError,
      SmsRejectedError,
      SmsReportSignatureError,
      SmsTimeoutError,
      SmsUnavailableError,
      SmsUncertainSendError,
      SmsVerifyAuthenticationError,
      SmsVerifyInvalidError,
      SmsVerifyNotFoundError,
      SmsVerifyProviderError,
      SmsVerifyQuotaError,
      SmsVerifyRejectedError,
      SmsVerifyTimeoutError,
      SmsVerifyUnavailableError,
    ]) {
      const error = new cls(params);
      const json = error.toPublicJSON();
      assert.deepEqual(json.params, kept, cls.name);
      assert.ok(!json.message.includes('main') && !json.message.includes('fake'), json.message);
      assert.equal(errorTexts.localize(error), json.message, cls.name);
      assert.equal(error.params['driver'], 'fake', cls.name);
    }
  });
});

describe('the call limit', () => {
  test('[sms-t89] a send that outlasts callTimeoutMs fails with SmsTimeoutError and its signal aborts', async () => {
    vi.useFakeTimers();
    const sms = FakeSms.create().configure({ callTimeoutMs: 500 }).attach();
    await sms.connect();
    sms.native.gate = new Promise(() => undefined);
    const sending = testTool.rejectionOf(sms.send(MESSAGE));
    await vi.advanceTimersByTimeAsync(500);
    const e = await sending;
    assert.ok(e instanceof SmsTimeoutError);
    testMatch.like(e.params, { connection: 'main', driver: 'fake', op: 'send', $status: 504 });
    assert.equal(sms.native.signals[0]?.aborted, true);
  });

  test('[sms-t90] the default limit is a minute; 0 turns it off', async () => {
    vi.useFakeTimers();
    assert.equal(SMS_CALL_TIMEOUT_MS, 60_000);
    const sms = FakeSms.create().configure({ callTimeoutMs: 0 }).attach();
    await sms.connect();
    let release = (): void => undefined;
    sms.native.gate = new Promise((resolve) => {
      release = resolve;
    });
    const sending = sms.send(MESSAGE);
    await vi.advanceTimersByTimeAsync(SMS_CALL_TIMEOUT_MS * 2);
    release();
    testMatch.like(await sending, { messageId: 'fake-1' });
    assert.equal(sms.native.signals[0]?.aborted, false);
  });

  test('[sms-t91] a send within the limit leaves its signal alone', async () => {
    const sms = FakeSms.create().configure({}).attach();
    await sms.connect();
    testMatch.same(await sms.send(MESSAGE), {
      messageId: 'fake-1',
      results: [{ to: '+12025550142', isAccepted: true, messageId: 'fake-1', segments: 1 }],
      accepted: ['+12025550142'],
      refused: [],
    });
    assert.equal(sms.native.signals[0]?.aborted, false);
  });
});

describe('lifecycle', () => {
  test('[sms-t92] native before connect is a developer error; send fails as unavailable', async () => {
    const sms = FakeSms.create().configure({}).attach();
    assert.equal(
      testTool.codeOf(() => sms.native),
      'leyyo.sms.not-open',
    );
    await assert.rejects(sms.send(MESSAGE), SmsUnavailableError);
    await assert.rejects(sms.ping(), SmsUnavailableError);
  });

  test('[sms-t93] ping asks the driver; close closes the client once', async () => {
    const sms = FakeSms.create().configure({}).attach();
    await sms.connect();
    const client = sms.native;
    await sms.ping();
    assert.equal(client.pings, 1);
    await sms.close();
    await sms.close();
    assert.equal(client.isClosed, true);
    assert.equal(sms.isConnected, false);
  });

  test('[sms-t94] the static configure and named start the chain', () => {
    const main = FakeSms.configure({}).attach();
    const alerts = FakeSms.named('alerts').configure({}).attach();
    assert.equal(smses.get(), main);
    assert.equal(smses.get(FakeSms, 'alerts'), alerts);
  });
});

describe('one recipient per call', () => {
  test('[sms-t95] a refused number is a result; another error stops the send; all refused throws', async () => {
    const sms = FakeSms.create().configure({}).attach();
    await sms.connect();
    sms.native.isEach = true;
    const to = ['+12025550142', '+15145550142', '+447700900123'];
    sms.native.failFor = new Map([['+15145550142', fakeLibraryError({ status: 400 })]]);
    const sent = await sms.send({ to, text: 'Hi' });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    testMatch.same(sent.refused, ['+15145550142']);
    testMatch.like(sent.results[1], { isAccepted: false, reason: 'SmsRejectedError' });
    // The provider's count of parts wins over the base's.
    assert.equal(sent.results[0]?.segments, 3);
    assert.equal(sent.messageId, 'each-+12025550142');
    sms.native.failFor = new Map([['+447700900123', fakeLibraryError({ status: 401 })]]);
    await assert.rejects(sms.send({ to, text: 'Hi' }), SmsAuthenticationError);
    const invalid = new SmsInvalidNumberError({ connection: 'main', op: 'send' });
    sms.native.failFor = new Map([['+12025550142', invalid]]);
    assert.equal(await testTool.rejectionOf(sms.send({ to: to[0] ?? '', text: 'Hi' })), invalid);
  });

  test('[sms-t301] a send stopped halfway says which recipients got it, may have, or never did', async () => {
    const sms = FakeSms.create().configure({}).attach();
    await sms.connect();
    sms.native.isEach = true;
    const to = [
      '+12025550101',
      '+12025550102',
      '+12025550103',
      '+12025550104',
      '+12025550105',
      '+12025550106',
    ];
    const outcomesOf = (e: unknown): SmsRecipientOutcomes | undefined =>
      e instanceof BaseError ? (e.sensitive['recipients'] as SmsRecipientOutcomes) : undefined;
    // A 500 for the first: it may have been sent; the next three went; the last two never started.
    sms.native.failFor = new Map([[to[0] ?? '', fakeLibraryError({ status: 500 })]]);
    const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
    assert.ok(e instanceof SmsProviderError, String(e));
    testMatch.same(outcomesOf(e), {
      accepted: to.slice(1, 4),
      refused: [],
      unknown: to.slice(0, 1),
      unsent: to.slice(4),
    });
    // Counts in the params; the numbers stay out of them and of the log line.
    testMatch.same(e.params['recipients'], { accepted: 3, refused: 0, unknown: 1, unsent: 2 });
    assert.ok(!JSON.stringify(e.params).includes('+1202'));
    // A refused connection never reached the provider: that recipient can be sent again.
    sms.native.failFor = new Map([[to[0] ?? '', fakeLibraryError({ code: 'ECONNREFUSED' })]]);
    testMatch.like(outcomesOf(await testTool.rejectionOf(sms.send({ to, text: 'Hi' }))), {
      unknown: [],
      unsent: [to[0], to[4], to[5]],
    });
  });

  test('[sms-t302] a send in one call that fails: all unknown, or all unsent when it surely never went', async () => {
    const sms = FakeSms.create().configure({ callTimeoutMs: 50 }).attach();
    await sms.connect();
    const to = ['+12025550101', '+12025550102'];
    const cases: [Error | undefined, keyof SmsRecipientOutcomes][] = [
      [fakeLibraryError({ status: 503 }), 'unknown'],
      [fakeLibraryError({ status: 500 }), 'unknown'],
      [fakeLibraryError({ code: 'ECONNRESET' }), 'unknown'],
      [fakeLibraryError({ code: 'ECONNREFUSED' }), 'unsent'],
      [fakeLibraryError({ status: 429 }), 'unsent'],
      [fakeLibraryError({ status: 401 }), 'unsent'],
      [fakeLibraryError({ status: 400 }), 'refused'],
      // A call past callTimeoutMs.
      [undefined, 'unknown'],
    ];
    for (const [error, kind] of cases) {
      if (error === undefined) {
        sms.native.gate = new Promise(() => undefined);
      } else {
        sms.native.next = error;
      }
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof BaseError, String(e));
      const outcomes = e.sensitive['recipients'] as SmsRecipientOutcomes;
      testMatch.same(outcomes[kind], to, `${String(error)}: ${kind}`);
    }
  });
});
