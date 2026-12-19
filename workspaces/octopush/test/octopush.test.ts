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
  SMS_OCTOPUSH_BASE_URL,
  SMS_OCTOPUSH_CONFIG,
  SMS_OCTOPUSH_MAX_RECIPIENTS,
  SmsOctopush,
  SmsOctopushConfig,
  type SmsOctopushOptions,
} from '@leyyo/sms-octopush';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { balanceOf, bodyOf, errorOf, KEYS, sentOf } from './octopush-api.ts';

const api = useFakeApi((request) =>
  request.path === '/v1/public/wallet/check-balance'
    ? balanceOf()
    : sentOf(request, api.delivered, 2),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An Octopush connection to the fake, open. */
async function connected(extra: Partial<SmsOctopushOptions> = {}): Promise<SmsOctopush> {
  attachFetch();
  const sms = SmsOctopush.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t790] one campaign to every recipient, the login and key as headers; the ticket as batch id', async () => {
    const before = api.requests().length;
    const sms = await connected({ purpose: 'alert', smsType: 'sms_low_cost' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const soon = new Date(Date.now() + 60 * 60 * 1000);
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
    assert.equal(request.path, '/v1/public/sms-campaign/send');
    assert.equal(request.headers['api-login'], KEYS.login);
    assert.equal(request.headers['api-key'], KEYS.apiKey);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    testMatch.same(bodyOf(request), {
      text: 'Your bike waits at the branch.',
      recipients: [{ phone_number: '+12025550142' }, { phone_number: '+447700900123' }],
      sender: 'Velo',
      send_at: soon.toISOString(),
      purpose: 'alert',
      type: 'sms_low_cost',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId === undefined));
    assert.ok(sent.messageId.startsWith('sms_'));
  });

  test('[sms-t791] only the given fields; parts that do not divide evenly are counted by the base', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    api.next.push({
      status: 201,
      body: { ticket_number: 'sms_x1', number_of_contacts: 2, number_of_sms_needed: 3 },
    });
    const sent = await sms.send({ to: ['+12025550142', '+12025550143'], text: 'Hi' });
    const [request] = api.requests().slice(before);
    testMatch.same(bodyOf(request), {
      text: 'Hi',
      recipients: [{ phone_number: '+12025550142' }, { phone_number: '+12025550143' }],
    });
    assert.equal(sent.messageId, 'sms_x1');
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[sms-t792] refused before the call: a template, a long text, a sender, too many recipients, validity, schedule', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_OCTOPUSH_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(4, '0')}`,
    );
    const cases: [string, Parameters<SmsOctopush['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['text', { to: '+12025550142', text: 'a'.repeat(1225) }],
      ['from', { to: '+12025550142', text: 'Hi', from: 'Ve' }],
      ['from', { to: '+12025550142', text: 'Hi', from: 'Velo Bikes' }],
      ['from', { to: '+12025550142', text: 'Hi', from: '+12025550100' }],
      ['to', { to: many, text: 'Hi' }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 60 * 60_000 }],
      [
        'send-at',
        { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 366 * 86_400_000) },
      ],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[sms-t793] the codes of Octopush first (also in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(103), SmsInvalidNumberError],
      [errorOf(181), SmsInvalidNumberError],
      [errorOf(121), SmsRejectedError],
      [errorOf(1341), SmsRejectedError],
      [errorOf(106), SmsAuthenticationError],
      [errorOf(113), SmsAuthenticationError],
      [errorOf(401, 401), SmsAuthenticationError],
      [errorOf(104), SmsQuotaError],
      [errorOf(2024), SmsQuotaError],
      [errorOf(500, 500), SmsProviderError],
      [errorOf(4242), SmsRejectedError],
      [errorOf(104, 200), SmsQuotaError],
      [errorOf(4242, 200), SmsProviderError],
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
    api.next.push(errorOf(121));
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    assert.equal(e.params['reason'], '121');
    api.next.push({ status: 200, body: { number_of_contacts: 1 } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t794] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t795] no login or no API key stops the connect', async () => {
    attachFetch();
    for (const [name, keys] of [
      ['no-login', { login: '', apiKey: KEYS.apiKey }],
      ['no-key', { login: KEYS.login, apiKey: ' ' }],
    ] as const) {
      const sms = SmsOctopush.named(name)
        .configure({ ...keys, baseUrl: api.url() })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.octopush.missing-credentials',
      );
    }
  });

  test('[sms-t796] ping reads the balance with the credentials; a refused key fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/v1/public/wallet/check-balance');
    assert.equal(request.headers['api-login'], KEYS.login);
    assert.equal(request.headers['api-key'], KEYS.apiKey);
    api.next.push(errorOf(401, 401));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push(errorOf(113, 200));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t797] the config and the address', () => {
    assert.equal(SMS_OCTOPUSH_CONFIG, 'leyyo.sms.octopush.SmsOctopushConfig');
    assert.equal(typeof SmsOctopushConfig, 'function');
    assert.equal(SMS_OCTOPUSH_BASE_URL, 'https://api.octopush.com');
    assert.equal(SMS_OCTOPUSH_MAX_RECIPIENTS, 500);
  });
});
