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
  SMS_TWILIO_BASE_URL,
  SMS_TWILIO_CONFIG,
  SmsTwilio,
  SmsTwilioConfig,
  type SmsTwilioOptions,
} from '@leyyo/sms-twilio';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, formOf, KEYS, sentOf } from './twilio-api.ts';

const api = useFakeApi(() => sentOf(api.delivered, '2'));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Twilio connection to the fake, open. */
async function connected(extra: Partial<SmsTwilioOptions> = {}): Promise<SmsTwilio> {
  attachFetch();
  const sms = SmsTwilio.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('[3.1] the request', () => {
  test('[3.1.1] one form per recipient, Basic of the account; the SID and the parts per result', async () => {
    const before = api.requests().length;
    const sms = await connected({ statusCallback: 'https://velo.example/sms', smartEncoded: true });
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
    assert.equal(first.path, `/2010-04-01/Accounts/${KEYS.accountSid}/Messages.json`);
    const basic = Buffer.from(`${KEYS.accountSid}:${KEYS.authToken}`).toString('base64');
    assert.equal(first.headers.authorization, `Basic ${basic}`);
    assert.equal(first.headers['correlation-id'], undefined);
    const forms = requests
      .map((r) => formOf(r))
      .sort((a, b) => (a['To'] ?? '').localeCompare(b['To'] ?? ''));
    testMatch.same(forms[0], {
      To: '+12025550142',
      From: '+12025550100',
      Body: 'Your bike waits at the branch.',
      // Seconds, rounded up.
      ValidityPeriod: '91',
      StatusCallback: 'https://velo.example/sms',
      SmartEncoded: 'true',
    });
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+15145550142']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('SM')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[3.1.2] an API key is the user of Basic; a messaging service sends without from and schedules', async () => {
    const before = api.requests().length;
    const sms = await connected({
      apiKeySid: 'SKvelo',
      apiKeySecret: 'key-secret',
      messagingServiceSid: 'MGvelo',
      from: undefined,
    });
    const sendAt = new Date(Date.now() + 60 * 60 * 1000);
    await sms.send({ to: '+12025550142', text: 'Hi', sendAt });
    const [request] = api.requests().slice(before);
    const basic = Buffer.from('SKvelo:key-secret').toString('base64');
    assert.equal(request?.headers.authorization, `Basic ${basic}`);
    testMatch.same(formOf(request), {
      To: '+12025550142',
      MessagingServiceSid: 'MGvelo',
      Body: 'Hi',
      SendAt: sendAt.toISOString(),
      ScheduleType: 'fixed',
    });
  });

  test('[3.1.3] refused before the call: no sender, a template, a long validity, a schedule without a service', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const cases: [string, Parameters<SmsTwilio['send']>[0]][] = [
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['template', { from: 'Velo', to: '+12025550142', template: { id: 'HX1' } }],
      ['validity', { from: 'Velo', to: '+12025550142', text: 'Hi', validityMs: 36_001_000 }],
      [
        'send-at',
        { from: 'Velo', to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 3_600_000) },
      ],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[3.1.4] a refused number is a refused result; the others are sent', async () => {
    const sms = await connected();
    api.next.push(errorOf(400, 21614));
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'SmsInvalidNumberError' },
    );
  });
});

describe('[3.2] errors', () => {
  test('[3.2.1] the codes of Twilio first, then the status', async () => {
    const sms = await connected();
    const cases: [number, number, SmsErrorClass][] = [
      [401, 20003, SmsAuthenticationError],
      [404, 20404, SmsAuthenticationError],
      [429, 20429, SmsQuotaError],
      [400, 21211, SmsInvalidNumberError],
      [400, 21212, SmsAuthenticationError],
      [400, 21408, SmsAuthenticationError],
      [400, 21606, SmsAuthenticationError],
      [400, 21610, SmsRejectedError],
      [400, 21611, SmsQuotaError],
      [400, 21612, SmsInvalidNumberError],
      [400, 21617, SmsRejectedError],
      [400, 21999, SmsRejectedError],
      [500, 20500, SmsProviderError],
      [503, 20503, SmsUnavailableError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${String(code)}: ${String(e)}`);
    }
    api.next.push({ status: 201, body: { status: 'queued' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[3.2.2] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[3.2.3] a wrong account or no secret stops the connect', async () => {
    attachFetch();
    const wrong = SmsTwilio.named('wrong')
      .configure({ accountSid: 'velo', authToken: 't' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(wrong.connect()),
      'leyyo.sms.twilio.invalid-account',
    );
    const none = SmsTwilio.named('none').configure({ accountSid: KEYS.accountSid }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.twilio.missing-credentials',
    );
  });
});

describe('[3.3] package', () => {
  test('[3.3.1] the config and the default address', () => {
    assert.equal(SMS_TWILIO_CONFIG, 'leyyo.sms.twilio.SmsTwilioConfig');
    assert.equal(SMS_TWILIO_BASE_URL, 'https://api.twilio.com');
    assert.equal(typeof SmsTwilioConfig, 'function');
  });
});
