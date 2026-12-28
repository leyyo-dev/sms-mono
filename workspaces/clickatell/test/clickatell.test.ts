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
  SMS_CLICKATELL_BASE_URL,
  SMS_CLICKATELL_CONFIG,
  SMS_CLICKATELL_MAX_RECIPIENTS,
  SmsClickatell,
  SmsClickatellConfig,
  type SmsClickatellOptions,
} from '@leyyo/sms-clickatell';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { BALANCE, errorOf, KEYS, rejectedOf, sentOf } from './clickatell-api.ts';

/** The error codes the fake answers for the recipients of the next send. */
let codes: (number | undefined)[] = [];

const api = useFakeApi((request) =>
  request.method === 'GET' ? BALANCE : sentOf(request, api.delivered, codes),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  codes = [];
});

/** A Clickatell connection to the fake, open. */
async function connected(extra: Partial<SmsClickatellOptions> = {}): Promise<SmsClickatell> {
  attachFetch();
  const sms = SmsClickatell.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t655] one message per recipient in one request, the key as it is; the ids', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const soon = new Date(Date.UTC(2030, 0, 2, 3, 4, 5, 678));
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      sendAt: soon,
      validityMs: 90_500,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v1/message');
    assert.equal(request.headers.authorization, KEYS.apiKey);
    assert.equal(request.headers['correlation-id'], undefined);
    const message = {
      channel: 'sms',
      content: 'Your bike waits at the branch.',
      from: '12025550100',
      clientMessageId: 'R-1001',
      scheduledDeliveryTime: '2030-01-02T03:04:06Z',
      // Minutes, rounded up.
      validityPeriod: 2,
    };
    testMatch.same(request.body, {
      messages: [
        { ...message, to: '12025550142' },
        { ...message, to: '447700900123' },
      ],
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.messageId?.startsWith('msg-')));
  });

  test('[sms-t656] only the given fields; refused before the call: a template, an alphanumeric sender, too many recipients', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: undefined });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const [request] = api.requests().slice(before);
    testMatch.same(request?.body, {
      messages: [{ channel: 'sms', to: '12025550142', content: 'Hi' }],
    });
    const many = Array.from(
      { length: SMS_CLICKATELL_MAX_RECIPIENTS + 1 },
      (_, i) => `+4477009${String(i).padStart(5, '0')}`,
    );
    const cases: [string, Parameters<SmsClickatell['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['from', { to: '+12025550142', text: 'Hi', from: 'Velo' }],
      ['to', { to: many, text: 'Hi' }],
    ];
    const after = api.requests().length;
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, after);
  });

  test('[sms-t657] a rejected recipient of a 207 is a refused result with its code', async () => {
    const sms = await connected();
    codes = [26];
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    testMatch.same(sent.accepted, ['+447700900123']);
    testMatch.same(sent.refused, ['+12025550142']);
    assert.equal(sent.results[0]?.reason, '26');
  });

  test('[sms-t658] every recipient rejected: the class of the first code', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [20, SmsQuotaError],
      [23, SmsRejectedError],
      [25, SmsInvalidNumberError],
      [26, SmsRejectedError],
      [27, SmsInvalidNumberError],
      [28, SmsAuthenticationError],
      [45, SmsAuthenticationError],
      [100, SmsRejectedError],
      [110, SmsAuthenticationError],
      [999, SmsRejectedError],
    ];
    for (const [code, cls] of cases) {
      // In a 2xx answer, and as the 400 of message-level errors.
      codes = [code];
      const inside = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(inside instanceof cls, `${String(code)}: ${String(inside)}`);
      assert.equal(inside.params['reason'], String(code));
      codes = [];
      api.next.push(rejectedOf(code));
      const outside = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(
        outside instanceof (code === 999 ? SmsRejectedError : cls),
        `${String(code)}: ${String(outside)}`,
      );
    }
  });
});

describe('errors', () => {
  test('[sms-t659] the codes of Clickatell first, then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(401, 1), SmsAuthenticationError],
      [errorOf(400, 2), SmsAuthenticationError],
      [errorOf(400, 3), SmsAuthenticationError],
      [errorOf(401, 7), SmsAuthenticationError],
      [errorOf(500, 18), SmsProviderError],
      [errorOf(503, 19), SmsUnavailableError],
      [errorOf(400, 21), SmsRejectedError],
      [errorOf(400, 22), SmsRejectedError],
      [errorOf(400, 43), SmsQuotaError],
      [{ status: 402 }, SmsRejectedError],
      [{ status: 404 }, SmsRejectedError],
      [{ status: 429 }, SmsQuotaError],
      [{ status: 502 }, SmsUnavailableError],
      [{ status: 500 }, SmsProviderError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
    }
    api.next.push({ status: 202, body: {} });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t660] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t661] no API key stops the connect', async () => {
    attachFetch();
    const noKey = SmsClickatell.named('no-key')
      .configure({ apiKey: '', baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noKey.connect()),
      'leyyo.sms.clickatell.missing-api-key',
    );
  });
});

describe('ping', () => {
  test('[sms-t662] ping reads the balance with the key; a wrong key or answer fails', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/v1/balance');
    assert.equal(request.headers.authorization, KEYS.apiKey);
    api.next.push(errorOf(401, 1));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: {} });
    await assert.rejects(sms.ping(), SmsProviderError);
  });
});

describe('package', () => {
  test('[sms-t663] the config and the constants', () => {
    assert.equal(SMS_CLICKATELL_CONFIG, 'leyyo.sms.clickatell.SmsClickatellConfig');
    assert.equal(SMS_CLICKATELL_BASE_URL, 'https://platform.clickatell.com');
    assert.equal(SMS_CLICKATELL_MAX_RECIPIENTS, 100);
    assert.equal(typeof SmsClickatellConfig, 'function');
  });
});
