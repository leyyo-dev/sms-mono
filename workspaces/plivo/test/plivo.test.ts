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
  SMS_PLIVO_BASE_URL,
  SMS_PLIVO_CONFIG,
  SmsPlivo,
  SmsPlivoConfig,
  type SmsPlivoOptions,
} from '@leyyo/sms-plivo';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, errorOf, invalidOf, KEYS, sentOf } from './plivo-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Plivo connection to the fake, open. */
async function connected(extra: Partial<SmsPlivoOptions> = {}): Promise<SmsPlivo> {
  attachFetch();
  const sms = SmsPlivo.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t192] one JSON body per recipient, Basic of the Auth ID; the uuid per result', async () => {
    const before = api.requests().length;
    const sms = await connected({
      statusUrl: 'https://velo.example/sms',
      statusMethod: 'POST',
      log: 'content_only',
      trackable: true,
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+15145550142'],
      text: 'Your bike waits at the branch.',
      validityMs: 90_500,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, `/v1/Account/${KEYS.authId}/Message/`);
    const basic = Buffer.from(`${KEYS.authId}:${KEYS.authToken}`).toString('base64');
    assert.equal(first.headers.authorization, `Basic ${basic}`);
    assert.equal(first.headers['correlation-id'], undefined);
    assert.match(first.headers['content-type'] ?? '', /application\/json/);
    const bodies = requests
      .map((r) => bodyOf(r))
      .sort((a, b) => String(a['dst']).localeCompare(String(b['dst'])));
    testMatch.same(bodies[0], {
      src: '+12025550100',
      dst: '+12025550142',
      text: 'Your bike waits at the branch.',
      type: 'sms',
      url: 'https://velo.example/sms',
      method: 'POST',
      log: 'content_only',
      trackable: true,
      // Seconds, rounded up.
      message_expiry: 91,
    });
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+15145550142']);
    // Plivo answers no parts: the base's count.
    assert.ok(sent.results.every((r) => r.segments === 1 && r.messageId?.startsWith('0000')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t193] a Powerpack sends without from; a validity of 3 hours is Plivo’s default', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: undefined, powerpackUuid: 'pp-velo' });
    await sms.send({ to: '+12025550142', text: 'Hi', validityMs: 3 * 60 * 60 * 1000 });
    const [request] = api.requests().slice(before);
    testMatch.same(bodyOf(request ?? assert.fail('no request')), {
      powerpack_uuid: 'pp-velo',
      dst: '+12025550142',
      text: 'Hi',
      type: 'sms',
    });
  });

  test('[sms-t194] refused before the call: no sender, a template, a schedule, a validity, a long text', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const base = { from: 'Velo', to: '+12025550142' };
    const cases: [string, Parameters<SmsPlivo['send']>[0]][] = [
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['template', { ...base, template: { id: 'rental' } }],
      ['send-at', { ...base, text: 'Hi', sendAt: new Date(Date.now() + 3_600_000) }],
      ['validity', { ...base, text: 'Hi', validityMs: 4000 }],
      ['validity', { ...base, text: 'Hi', validityMs: 10_800_001 }],
      ['text', { ...base, text: 'a'.repeat(1601) }],
      ['text', { ...base, text: 'ş'.repeat(738) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t195] a number in invalid_number is a refused result; the others are sent', async () => {
    const sms = await connected();
    api.next.push(invalidOf('12025550142'));
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'SmsInvalidNumberError' },
    );
  });
});

describe('errors', () => {
  test('[sms-t196] the status, the account of the address and the text of the error', async () => {
    const sms = await connected();
    const cases: [number, string, SmsErrorClass][] = [
      [401, 'authentication_failed', SmsAuthenticationError],
      [404, 'not found', SmsAuthenticationError],
      [429, 'rate_limit_exceeded', SmsQuotaError],
      [400, 'insufficient credit', SmsQuotaError],
      [400, 'invalid dst number', SmsInvalidNumberError],
      [400, 'src parameter is not a number of the account', SmsAuthenticationError],
      [400, 'invalid_parameter', SmsRejectedError],
      [405, 'method not allowed', SmsRejectedError],
      [500, 'server error', SmsProviderError],
      [503, 'unavailable', SmsUnavailableError],
    ];
    for (const [status, error, cls] of cases) {
      api.next.push(errorOf(status, error));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${error}: ${String(e)}`);
    }
    api.next.push({ status: 202, body: { api_id: 'x', message: 'message(s) queued' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t197] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t198] a wrong account, no token or a wrong option stops the connect', async () => {
    attachFetch();
    const cases: [string, Partial<SmsPlivoOptions>, string][] = [
      ['account', { authId: 'MA/velo' }, 'leyyo.sms.plivo.invalid-account'],
      ['token', { authToken: '' }, 'leyyo.sms.plivo.missing-credentials'],
      ['method', { statusMethod: 'PUT' }, 'leyyo.sms.plivo.wrong-option'],
      ['log', { log: 'none' }, 'leyyo.sms.plivo.wrong-option'],
    ];
    for (const [name, extra, code] of cases) {
      const sms = SmsPlivo.named(name)
        .configure({ ...KEYS, ...extra })
        .attach();
      assert.equal(await testTool.rejectionCodeOf(sms.connect()), code);
    }
  });
});

describe('package', () => {
  test('[sms-t199] the config and the default address', () => {
    assert.equal(SMS_PLIVO_CONFIG, 'leyyo.sms.plivo.SmsPlivoConfig');
    assert.equal(SMS_PLIVO_BASE_URL, 'https://api.plivo.com');
    assert.equal(typeof SmsPlivoConfig, 'function');
  });
});
