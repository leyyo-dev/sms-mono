import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { ServiceUnavailableError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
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

describe('[5.1] errors of the library', () => {
  test('[5.1.1] statuses and socket codes come out as the classes, the original as the cause', async () => {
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
      testMatch.like(e.params, { connection: 'main', op: 'send' });
      assert.equal(e.$causes[0], cause);
    }
  });

  test('[5.1.2] an error of the platform comes out as it is', async () => {
    const sms = FakeSms.create().configure({}).attach();
    await sms.connect();
    const own = new SmsQuotaError({ connection: 'main', op: 'send' });
    sms.native.next = own;
    assert.equal(await testTool.rejectionOf(sms.send(MESSAGE)), own);
  });

  test('[5.1.3] another error of the platform goes through the driver; unmapped, it comes out as it is', async () => {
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
});

describe('[5.2] the call limit', () => {
  test('[5.2.1] a send that outlasts callTimeoutMs fails with SmsTimeoutError and its signal aborts', async () => {
    vi.useFakeTimers();
    const sms = FakeSms.create().configure({ callTimeoutMs: 500 }).attach();
    await sms.connect();
    sms.native.gate = new Promise(() => undefined);
    const sending = testTool.rejectionOf(sms.send(MESSAGE));
    await vi.advanceTimersByTimeAsync(500);
    const e = await sending;
    assert.ok(e instanceof SmsTimeoutError);
    testMatch.like(e.params, { connection: 'main', op: 'send', $status: 504 });
    assert.equal(sms.native.signals[0]?.aborted, true);
  });

  test('[5.2.2] the default limit is a minute; 0 turns it off', async () => {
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

  test('[5.2.3] a send within the limit leaves its signal alone', async () => {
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

describe('[5.3] lifecycle', () => {
  test('[5.3.1] native before connect is a developer error; send fails as unavailable', async () => {
    const sms = FakeSms.create().configure({}).attach();
    assert.equal(
      testTool.codeOf(() => sms.native),
      'leyyo.sms.not-open',
    );
    await assert.rejects(sms.send(MESSAGE), SmsUnavailableError);
    await assert.rejects(sms.ping(), SmsUnavailableError);
  });

  test('[5.3.2] ping asks the driver; close closes the client once', async () => {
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

  test('[5.3.3] the static configure and named start the chain', () => {
    const main = FakeSms.configure({}).attach();
    const alerts = FakeSms.named('alerts').configure({}).attach();
    assert.equal(smses.get(), main);
    assert.equal(smses.get(FakeSms, 'alerts'), alerts);
  });
});

describe('[5.4] one recipient per call', () => {
  test('[5.4.1] a refused number is a result; another error stops the send; all refused throws', async () => {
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
});
