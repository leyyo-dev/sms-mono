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
  SmsTimeoutError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
} from '@leyyo/sms';
import {
  SMS_TELNYX_BASE_URL,
  SMS_TELNYX_CONFIG,
  SmsTelnyx,
  SmsTelnyxConfig,
  type SmsTelnyxOptions,
} from '@leyyo/sms-telnyx';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, sentOf } from './telnyx-api.ts';

const api = useFakeApi(() => sentOf(api.delivered, 2));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Telnyx connection to the fake, open. */
async function connected(extra: Partial<SmsTelnyxOptions> = {}): Promise<SmsTelnyx> {
  attachFetch();
  const sms = SmsTelnyx.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t211] one JSON body per recipient, the key as Bearer; the id and the parts per result', async () => {
    const before = api.requests().length;
    const sms = await connected({
      profileSecret: 'profile-secret',
      webhookUrl: 'https://velo.example/sms',
      webhookFailoverUrl: 'https://velo.example/sms-2',
      useProfileWebhooks: false,
      autoDetect: true,
      encoding: 'gsm7',
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sendAt = new Date(Date.now() + 60 * 60 * 1000);
    const sent = await sms.send({
      to: ['+12025550142', '+15145550142'],
      text: 'Your bike waits at the branch.',
      sendAt,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, '/v2/messages');
    assert.equal(first.headers.authorization, `Bearer ${KEYS.apiKey}`);
    assert.equal(first.headers['x-profile-secret'], 'profile-secret');
    assert.equal(first.headers['correlation-id'], undefined);
    const bodies = requests
      .map((r) => bodyOf(r))
      .sort((a, b) => String(a['to']).localeCompare(String(b['to'])));
    testMatch.same(bodies[0], {
      from: '+12025550100',
      messaging_profile_id: KEYS.messagingProfileId,
      to: '+12025550142',
      text: 'Your bike waits at the branch.',
      type: 'SMS',
      send_at: sendAt.toISOString(),
      webhook_url: 'https://velo.example/sms',
      webhook_failover_url: 'https://velo.example/sms-2',
      use_profile_webhooks: false,
      auto_detect: true,
      encoding: 'gsm7',
    });
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+15145550142']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('40385f64')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t212] a messaging profile sends without from, from its number pool', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: undefined });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const [request] = api.requests().slice(before);
    testMatch.same(bodyOf(request ?? assert.fail('no request')), {
      messaging_profile_id: KEYS.messagingProfileId,
      to: '+12025550142',
      text: 'Hi',
      type: 'SMS',
    });
  });

  test('[sms-t213] refused before the call: no sender, a sender id without a profile, a template, a validity, a schedule out of range', async () => {
    const sms = await connected({ messagingProfileId: undefined, from: undefined });
    const before = api.requests().length;
    const base = { from: '+12025550100', to: '+12025550142' };
    const hour = 60 * 60 * 1000;
    const cases: [string, Parameters<SmsTelnyx['send']>[0]][] = [
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['from', { from: 'Velo', to: '+12025550142', text: 'Hi' }],
      ['template', { ...base, template: { id: 'rental' } }],
      ['validity', { ...base, text: 'Hi', validityMs: hour }],
      ['send-at', { ...base, text: 'Hi', sendAt: new Date(Date.now() + 60_000) }],
      ['send-at', { ...base, text: 'Hi', sendAt: new Date(Date.now() + 6 * 24 * hour) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t214] a refused number or a failed status is a refused result; the others are sent', async () => {
    const sms = await connected();
    api.next.push(errorOf(400, '40310'));
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: '40310' },
    );
    api.next.push(sentOf(99, 1, 'sending_failed'));
    const failed = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    testMatch.like(
      failed.results.find((r) => !r.isAccepted),
      { reason: 'sending_failed' },
    );
  });
});

describe('errors', () => {
  test('[sms-t215] the codes of Telnyx first, then the status', async () => {
    const sms = await connected();
    const cases: [number, string, SmsErrorClass][] = [
      [400, '10001', SmsAuthenticationError],
      [400, '10002', SmsInvalidNumberError],
      [408, '10008', SmsTimeoutError],
      [401, '10009', SmsAuthenticationError],
      [403, '10010', SmsAuthenticationError],
      [429, '10011', SmsQuotaError],
      [400, '10016', SmsInvalidNumberError],
      [503, '10037', SmsUnavailableError],
      [403, '10038', SmsAuthenticationError],
      [403, '10039', SmsQuotaError],
      [401, '20001', SmsAuthenticationError],
      [401, '20002', SmsAuthenticationError],
      [403, '20003', SmsAuthenticationError],
      [401, '20006', SmsAuthenticationError],
      [401, '20008', SmsAuthenticationError],
      [403, '20012', SmsAuthenticationError],
      [403, '20013', SmsAuthenticationError],
      [403, '20014', SmsAuthenticationError],
      [403, '20015', SmsAuthenticationError],
      [403, '20016', SmsAuthenticationError],
      [403, '20017', SmsAuthenticationError],
      [402, '20100', SmsQuotaError],
      [400, '40001', SmsInvalidNumberError],
      [400, '40002', SmsRejectedError],
      [400, '40003', SmsRejectedError],
      [400, '40004', SmsRejectedError],
      [400, '40008', SmsRejectedError],
      [400, '40009', SmsRejectedError],
      [400, '40010', SmsAuthenticationError],
      [400, '40011', SmsQuotaError],
      [400, '40012', SmsInvalidNumberError],
      [400, '40013', SmsAuthenticationError],
      [400, '40015', SmsRejectedError],
      [400, '40016', SmsQuotaError],
      [400, '40017', SmsRejectedError],
      [400, '40018', SmsQuotaError],
      [400, '40020', SmsRejectedError],
      [400, '40100', SmsAuthenticationError],
      [400, '40300', SmsRejectedError],
      [400, '40301', SmsInvalidNumberError],
      [400, '40302', SmsRejectedError],
      [400, '40305', SmsAuthenticationError],
      [400, '40306', SmsAuthenticationError],
      [400, '40307', SmsAuthenticationError],
      [400, '40309', SmsAuthenticationError],
      [400, '40310', SmsInvalidNumberError],
      [403, '40311', SmsAuthenticationError],
      [403, '40312', SmsAuthenticationError],
      [403, '40313', SmsAuthenticationError],
      [403, '40314', SmsAuthenticationError],
      [400, '40315', SmsAuthenticationError],
      [400, '40316', SmsRejectedError],
      [400, '40318', SmsQuotaError],
      [400, '40319', SmsInvalidNumberError],
      [400, '40320', SmsAuthenticationError],
      [400, '40321', SmsAuthenticationError],
      [400, '40322', SmsRejectedError],
      [400, '40325', SmsAuthenticationError],
      [400, '40328', SmsRejectedError],
      [400, '40329', SmsAuthenticationError],
      [400, '40330', SmsAuthenticationError],
      [400, '40331', SmsAuthenticationError],
      [400, '40333', SmsQuotaError],
      [422, '10027', SmsRejectedError],
      [500, '10007', SmsProviderError],
      [502, '99999', SmsUnavailableError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${code}: ${String(e)}`);
    }
    api.next.push({ status: 200, body: { data: { parts: 1 } } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t216] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t217] no API key stops the connect', async () => {
    attachFetch();
    const none = SmsTelnyx.named('none').configure({ apiKey: '' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.telnyx.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t218] the config and the default address', () => {
    assert.equal(SMS_TELNYX_CONFIG, 'leyyo.sms.telnyx.SmsTelnyxConfig');
    assert.equal(SMS_TELNYX_BASE_URL, 'https://api.telnyx.com');
    assert.equal(typeof SmsTelnyxConfig, 'function');
  });
});
