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
  SMS_TEXTMAGIC_BASE_URL,
  SMS_TEXTMAGIC_CONFIG,
  SmsTextmagic,
  SmsTextmagicConfig,
  type SmsTextmagicOptions,
} from '@leyyo/sms-textmagic';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, errorOf, invalidPhonesOf, KEYS, scheduledOf, sentOf } from './textmagic-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Textmagic connection to the fake, open. */
async function connected(extra: Partial<SmsTextmagicOptions> = {}): Promise<SmsTextmagic> {
  attachFetch();
  const sms = SmsTextmagic.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t856] one JSON body per recipient, the credentials in X-TM-*; the message id per result', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: '1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, '/api/v2/messages');
    assert.equal(first.headers['x-tm-username'], KEYS.username);
    assert.equal(first.headers['x-tm-key'], KEYS.apiKey);
    assert.equal(first.headers.authorization, undefined);
    assert.equal(first.headers['correlation-id'], undefined);
    const bodies = requests
      .map((r) => bodyOf(r))
      .sort((a, b) => String(a['phones']).localeCompare(String(b['phones'])));
    testMatch.same(bodies, [
      {
        text: 'Your bike waits at the branch.',
        phones: '12025550142',
        from: 'Velo',
        referenceId: 1001,
      },
      {
        text: 'Your bike waits at the branch.',
        phones: '447700900123',
        from: 'Velo',
        referenceId: 1001,
      },
    ]);
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+447700900123']);
    assert.ok(
      sent.results.every((r) => /^495760\d\d$/.test(r.messageId ?? '') && r.segments === 1),
    );
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t857] a scheduled message is one call to every number with sendingTime; its schedule id is the message id', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    api.next.push(scheduledOf(7));
    const sendAt = new Date('2031-05-04T09:08:07.600Z');
    const sent = await sms.send({ to: ['+12025550142', '+12025550143'], text: 'Hi', sendAt });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    testMatch.same(bodyOf(requests[0] ?? assert.fail('no request')), {
      text: 'Hi',
      phones: '12025550142,12025550143',
      sendingTime: Date.parse('2031-05-04T09:08:08Z') / 1000,
    });
    assert.equal(sent.messageId, '7207');
    assert.equal(sent.accepted.length, 2);
    assert.ok(sent.results.every((r) => r.messageId === undefined));
  });

  test('[sms-t858] a numeric template without values goes as templateId; a phone sender loses its +; a reference that is no integer is dropped', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({
      to: '+12025550142',
      from: '+447700900100',
      template: { id: '10541' },
      reference: 'R-1001',
    });
    const [request] = api.requests().slice(before);
    testMatch.same(bodyOf(request ?? assert.fail('no request')), {
      templateId: 10541,
      phones: '12025550142',
      from: '447700900100',
    });
  });

  test('[sms-t859] refused before the call: a template with values or a word id, a validity, a text over 6 parts', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsTextmagic['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental' } }],
      ['template', { to: '+12025550142', template: { id: '10541', data: { branch: 'Moda' } } }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 60_000 }],
      ['text', { to: '+12025550142', text: 'Your bike waits at the branch. '.repeat(40) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t860] a refused number is a refused result; the others are sent', async () => {
    const sms = await connected();
    api.next.push(invalidPhonesOf());
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'SmsInvalidNumberError' },
    );
  });

  test('[sms-t861] ping calls GET /api/v2/ping with the credentials', async () => {
    const sms = await connected();
    const before = api.requests().length;
    api.next.push({
      status: 200,
      body: { userId: 123, ping: 'pong', utcDateTime: '2026-12-18T00:00:00.000Z' },
    });
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/api/v2/ping');
    assert.equal(request.headers['x-tm-key'], KEYS.apiKey);
    api.next.push(errorOf(401, 'Wrong username and token combination.'));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('errors', () => {
  test('[sms-t862] a 400 of phones is an invalid number, the rest by status; a 201 without the id', async () => {
    const sms = await connected();
    const cases: [number, string, unknown, SmsErrorClass][] = [
      [400, 'Validation Failed', { fields: { phones: ['invalid'] } }, SmsInvalidNumberError],
      [400, 'Validation Failed', { common: ['Text or template is required.'] }, SmsRejectedError],
      [401, 'Wrong username and token combination.', null, SmsAuthenticationError],
      [403, 'Forbidden', null, SmsAuthenticationError],
      [404, 'Resource does not exist.', null, SmsRejectedError],
      [429, 'Too Many Requests', null, SmsQuotaError],
      [500, 'Internal server error.', null, SmsProviderError],
      [502, 'Bad Gateway', null, SmsUnavailableError],
      [503, 'Service unavailable.', null, SmsUnavailableError],
      [504, 'Gateway Timeout', null, SmsTimeoutError],
    ];
    for (const [status, message, errors, cls] of cases) {
      api.next.push(errorOf(status, message, errors));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${message}: ${String(e)}`);
    }
    api.next.push({ status: 201, body: { id: 1, type: 'session', sessionId: 1 } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t863] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t864] no user name or no API key stops the connect', async () => {
    attachFetch();
    for (const [name, options] of [
      ['no-user', { username: ' ', apiKey: 'k' }],
      ['no-key', { username: 'u', apiKey: '' }],
    ] as const) {
      const none = SmsTextmagic.named(name).configure(options).attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.textmagic.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t865] the config and the default address', () => {
    assert.equal(SMS_TEXTMAGIC_CONFIG, 'leyyo.sms.textmagic.SmsTextmagicConfig');
    assert.equal(SMS_TEXTMAGIC_BASE_URL, 'https://rest.textmagic.com');
    assert.equal(typeof SmsTextmagicConfig, 'function');
  });
});
