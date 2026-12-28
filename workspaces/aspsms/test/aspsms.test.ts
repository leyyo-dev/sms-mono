import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { inspect } from 'node:util';
import { BaseError, provider } from '@leyyo/core';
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
  type SmsRecipientOutcomes,
} from '@leyyo/sms';
import {
  SMS_ASPSMS_BASE_URL,
  SMS_ASPSMS_CONFIG,
  SMS_ASPSMS_MAX_PARTS,
  SMS_ASPSMS_MAX_RECIPIENTS,
  SmsAspsms,
  SmsAspsmsConfig,
  type SmsAspsmsOptions,
} from '@leyyo/sms-aspsms';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { bodyOf, KEYS, statusOf, transactionsOf } from './aspsms-api.ts';

const api = useFakeApi((request) =>
  request.path === '/CheckCredits' ? statusOf(1, { Credits: '204.5' }) : statusOf(1),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An ASPSMS connection to the fake, open. */
async function connected(extra: Partial<SmsAspsmsOptions> = {}): Promise<SmsAspsms> {
  attachFetch();
  const sms = SmsAspsms.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t1142] one request to every recipient, each with a transaction id of its own, its message id', async () => {
    const before = api.requests().length;
    const sms = await connected({
      affiliateId: 'A-1',
      callbackUrl: 'https://velo.example/sms/aspsms?secret=k',
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    // Half a second over: the time is rounded up, never early.
    const soon = new Date('2027-03-01T09:30:00.500Z');
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      sendAt: soon,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/SendTextSMS');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    const callback =
      'https://velo.example/sms/aspsms?secret=k&TRN=<TRN>&RCPNT=<RCPNT>&DST=<DST>&RSN=<RSN>&DSCTSUTC=<DSCTSUTC>&ID=';
    const { Recipients: recipients, ...fields } = bodyOf(request);
    testMatch.same(fields, {
      UserName: KEYS.userKey,
      Password: KEYS.password,
      Originator: 'Velo',
      MessageText: 'Your bike waits at the branch.',
      ForceGSM7bit: false,
      DeferredDeliveryTime: '2027-03-01T09:30:01Z',
      URLBufferedMessageNotification: callback,
      URLDeliveryNotification: callback,
      URLNonDeliveryNotification: callback,
      AffiliateID: 'A-1',
    });
    assert.ok(Array.isArray(recipients) && recipients.length === 2);
    const ids = transactionsOf(request);
    testMatch.same([...ids.keys()], ['+12025550142', '+447700900123']);
    assert.equal(new Set(ids.values()).size, 2);
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    for (const result of sent.results) {
      assert.match(result.messageId ?? '', /^[0-9a-f]{20}$/);
      assert.equal(result.messageId, ids.get(result.to));
      assert.equal(result.segments, 1);
    }
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t1143] only the given fields; a phone number as the sender keeps its +', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: '+12025550142', text: 'Şubede', from: '+12025550100' });
    const [request] = api.requests().slice(before);
    const { Recipients: recipients, ...fields } = bodyOf(request);
    testMatch.same(fields, {
      UserName: KEYS.userKey,
      Password: KEYS.password,
      Originator: '+12025550100',
      MessageText: 'Şubede',
      ForceGSM7bit: false,
    });
    assert.ok(Array.isArray(recipients) && recipients.length === 1);
  });

  test('[sms-t1144] refused before the call: a template, a long text, a sender, too many recipients, validity', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const from = 'Velo';
    const many = Array.from(
      { length: SMS_ASPSMS_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(4, '0')}`,
    );
    const cases: [string, Parameters<SmsAspsms['send']>[0]][] = [
      ['template', { to: '+12025550142', from, template: { id: 'rental-ready' } }],
      ['text', { to: '+12025550142', from, text: 'a'.repeat(1378) }],
      ['text', { to: '+12025550142', from, text: 'ş'.repeat(604) }],
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['from', { to: '+12025550142', text: 'Hi', from: '12345' }],
      ['to', { to: many, from, text: 'Hi' }],
      ['validity', { to: '+12025550142', from, text: 'Hi', validityMs: 60 * 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    for (const text of ['a'.repeat(1377), 'ş'.repeat(603)]) {
      const sent = await sms.send({ to: '+12025550142', from, text });
      assert.equal(sent.results[0]?.segments, SMS_ASPSMS_MAX_PARTS);
    }
  });
});

describe('errors', () => {
  test('[sms-t1145] the status codes of ASPSMS first (in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof statusOf>, SmsErrorClass][] = [
      [statusOf(2), SmsUnavailableError],
      [statusOf(3), SmsAuthenticationError],
      [statusOf(5), SmsQuotaError],
      [statusOf(6), SmsTimeoutError],
      [statusOf(7), SmsProviderError],
      [statusOf(8), SmsAuthenticationError],
      [statusOf(9), SmsAuthenticationError],
      [statusOf(10), SmsRejectedError],
      [statusOf(20), SmsInvalidNumberError],
      [statusOf(22), SmsRejectedError],
      [statusOf(24), SmsUnavailableError],
      [statusOf(30), SmsAuthenticationError],
      [statusOf(40), SmsRejectedError],
      // Known to ASPSMS, but no answer of a send; and one it does not list.
      [statusOf(28), SmsProviderError],
      [statusOf(4242), SmsProviderError],
      [{ ...statusOf(5), status: 400 }, SmsQuotaError],
      [{ status: 200, body: { StatusInfo: 'OK' } }, SmsProviderError],
      [{ status: 200, body: '<html>maintenance</html>' }, SmsProviderError],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    api.next.push(statusOf(10));
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    assert.equal(e.params['reason'], '10');
  });

  test('[sms-t1146] a failure that may have sent is unknown, a refusal never; nothing is sent twice', async () => {
    const sms = await connected({ callTimeoutMs: 300 });
    const to = ['+12025550142', '+12025550143'];
    const cases: [FakeAnswer, keyof SmsRecipientOutcomes][] = [
      ['hang', 'unknown'],
      [statusOf(6), 'unknown'],
      [statusOf(7), 'unknown'],
      [statusOf(24), 'unknown'],
      [{ status: 500, body: 'Internal Server Error' }, 'unknown'],
      [{ status: 503, body: 'Service Unavailable' }, 'unknown'],
      [statusOf(3), 'unsent'],
      [statusOf(5), 'unsent'],
      [statusOf(10), 'refused'],
    ];
    for (const [reply, outcome] of cases) {
      const before = api.requests().length;
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof BaseError);
      const outcomes = e.sensitive['recipients'] as SmsRecipientOutcomes;
      testMatch.same(outcomes[outcome], to);
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1147] a server nothing listens on fails the send as unavailable; no error shows the credentials', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    const refused = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(refused instanceof SmsUnavailableError);
    smses.$testReset();
    const other = await connected();
    const errors: unknown[] = [refused];
    for (const reply of [statusOf(9), { status: 401, body: 'Unauthorized' }]) {
      api.next.push(reply);
      errors.push(await testTool.rejectionOf(other.send({ to: '+12025550142', text: 'Hi' })));
    }
    for (const e of errors) {
      const shown = inspect(e, { depth: 12, showHidden: true });
      assert.ok(!shown.includes(KEYS.password) && !shown.includes(KEYS.userKey));
    }
  });

  test('[sms-t1148] no userkey, no password or a callback address over 200 characters stops the connect', async () => {
    attachFetch();
    const missing = 'leyyo.sms.aspsms.missing-credentials';
    const cases: [string, Partial<SmsAspsmsOptions>, string][] = [
      ['no-user-key', { userKey: '' }, missing],
      ['no-password', { password: ' ' }, missing],
      [
        'long-callback',
        { callbackUrl: `https://velo.example/${'a'.repeat(150)}` },
        'leyyo.sms.aspsms.long-callback-url',
      ],
    ];
    for (const [name, options, code] of cases) {
      const sms = SmsAspsms.named(name)
        .configure({ ...KEYS, baseUrl: api.url(), ...options })
        .attach();
      assert.equal(await testTool.rejectionCodeOf(sms.connect()), code);
    }
  });

  test('[sms-t1149] ping reads the credits with the credentials; a refused password fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/CheckCredits');
    testMatch.same(bodyOf(request), { UserName: KEYS.userKey, Password: KEYS.password });
    api.next.push(statusOf(9));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t1152] the config, the address and the limits', () => {
    assert.equal(SMS_ASPSMS_CONFIG, 'leyyo.sms.aspsms.SmsAspsmsConfig');
    assert.equal(typeof SmsAspsmsConfig, 'function');
    assert.equal(SMS_ASPSMS_BASE_URL, 'https://json.aspsms.com');
    assert.equal(SMS_ASPSMS_MAX_RECIPIENTS, 1000);
    assert.equal(SMS_ASPSMS_MAX_PARTS, 9);
  });
});
