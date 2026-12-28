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
  SMS_SMSTO_BASE_URL,
  SMS_SMSTO_CONFIG,
  SMS_SMSTO_MAX_RECIPIENTS,
  SmsSmsto,
  SmsSmstoConfig,
  type SmsSmstoOptions,
} from '@leyyo/sms-smsto';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, campaignOf, errorOf, invalidToOf, KEYS, sentOf } from './smsto-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An SMS.to connection to the fake, open. */
async function connected(extra: Partial<SmsSmstoOptions> = {}): Promise<SmsSmsto> {
  attachFetch();
  const sms = SmsSmsto.configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t669] one JSON body per recipient, the key as Bearer; the message id per result', async () => {
    const before = api.requests().length;
    const sms = await connected({
      callbackUrl: 'https://velo.example/sms/smsto?secret=k#json',
      bypassOptout: true,
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, '/sms/send');
    assert.equal(first.headers.authorization, `Bearer ${KEYS.apiKey}`);
    assert.equal(first.headers['correlation-id'], undefined);
    const bodies = requests
      .map((r) => bodyOf(r))
      .sort((a, b) => String(a['to']).localeCompare(String(b['to'])));
    testMatch.same(bodies, [
      {
        message: 'Your bike waits at the branch.',
        to: '+12025550142',
        sender_id: 'Velo',
        callback_url: 'https://velo.example/sms/smsto?secret=k#json',
        bypass_optout: true,
      },
      {
        message: 'Your bike waits at the branch.',
        to: '+447700900123',
        sender_id: 'Velo',
        callback_url: 'https://velo.example/sms/smsto?secret=k#json',
        bypass_optout: true,
      },
    ]);
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.messageId?.startsWith('11ec-832f') && r.segments === 1));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t670] a scheduled message is one call with messages and scheduled_for in UTC; its campaign id is the message id', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    api.next.push(campaignOf(7));
    const sendAt = new Date('2031-05-04T09:08:07.600Z');
    const sent = await sms.send({ to: ['+12025550142', '+12025550143'], text: 'Hi', sendAt });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    testMatch.same(bodyOf(requests[0] ?? assert.fail('no request')), {
      messages: [
        { message: 'Hi', to: '+12025550142' },
        { message: 'Hi', to: '+12025550143' },
      ],
      scheduled_for: '2031-05-04 09:08:08',
      timezone: 'UTC',
    });
    assert.equal(sent.messageId, '11ec-8330-49701b2a-9992-000000000007');
    assert.equal(sent.accepted.length, 2);
    assert.ok(sent.results.every((r) => r.messageId === undefined));
  });

  test('[sms-t671] refused before the call: a template, a validity, a scheduled send over the recipient limit', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_SMSTO_MAX_RECIPIENTS + 1 },
      (_, index) => `+1202555${String(index).padStart(4, '0')}`,
    );
    const cases: [string, Parameters<SmsSmsto['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental' } }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 60_000 }],
      ['to', { to: many, text: 'Hi', sendAt: new Date(Date.now() + 60 * 60 * 1000) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t672] a refused number is a refused result; the others are sent', async () => {
    const sms = await connected();
    api.next.push(invalidToOf());
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'SmsInvalidNumberError' },
    );
  });
});

describe('errors', () => {
  test('[sms-t673] the texts of SMS.to first, then a 422 of to, then the status; also inside a 200', async () => {
    const sms = await connected();
    const cases: [number, string, unknown, SmsErrorClass][] = [
      [
        400,
        'Your balance is not enough to send message. Your current balance 0.1 .',
        [],
        SmsQuotaError,
      ],
      [401, 'Invalid API Key or Token', [], SmsAuthenticationError],
      [403, 'You do not have permission to perform this action', [], SmsAuthenticationError],
      [412, 'Precondition Failed', [], SmsAuthenticationError],
      [422, 'Validation failed', { to: ['The to field is invalid.'] }, SmsInvalidNumberError],
      [422, 'Validation failed', { message: ['The message field is required.'] }, SmsRejectedError],
      [400, 'Expiry time cannot be greater than 100', [], SmsRejectedError],
      [429, 'Too Many Attempts.', [], SmsQuotaError],
      [500, 'Internal server error.', [], SmsProviderError],
      [502, 'Bad Gateway', [], SmsUnavailableError],
      [503, 'Service Unavailable', [], SmsUnavailableError],
      [504, 'Gateway Timeout', [], SmsTimeoutError],
    ];
    for (const [status, message, data, cls] of cases) {
      api.next.push(errorOf(status, message, data));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${message}: ${String(e)}`);
    }
    api.next.push(errorOf(200, 'Your balance is not enough to send message.'));
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsQuotaError);
    api.next.push(errorOf(200, 'Something else'));
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
    api.next.push({ status: 200, body: { success: true } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t674] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t675] no API key stops the connect', async () => {
    attachFetch();
    const none = SmsSmsto.named('none').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.smsto.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t676] the config, the default address and the recipient limit', () => {
    assert.equal(SMS_SMSTO_CONFIG, 'leyyo.sms.smsto.SmsSmstoConfig');
    assert.equal(SMS_SMSTO_BASE_URL, 'https://api.sms.to');
    assert.equal(SMS_SMSTO_MAX_RECIPIENTS, 2000);
    assert.equal(typeof SmsSmstoConfig, 'function');
  });
});
