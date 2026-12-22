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
  SMS_BIRD_CONFIG,
  SMS_BIRD_MAX_VALIDITY_MS,
  SMS_BIRD_MIN_VALIDITY_MS,
  SmsBird,
  SmsBirdConfig,
  type SmsBirdOptions,
} from '@leyyo/sms-bird';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, sentOf } from './bird-api.ts';

const api = useFakeApi((request) => sentOf(request, api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Bird connection to the fake, open. */
async function connected(extra: Partial<SmsBirdOptions> = {}): Promise<SmsBird> {
  attachFetch();
  const sms = SmsBird.configure({
    apiKey: KEYS.apiKey,
    baseUrl: api.url(),
    from: 'Velo',
    category: 'transactional',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t1038] one call per recipient, the key as Bearer; the id and the segments of each message', async () => {
    const before = api.requests().length;
    const sms = await connected({
      messagingProfileId: 'smp_01krdgeqcxet5s7t44vh8rt9mg',
      callbackUrl: 'https://velo.example/sms/bird',
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      validityMs: 90_500,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.path, '/v1/sms/messages');
      assert.equal(request.headers.authorization, `Bearer ${KEYS.apiKey}`);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['idempotency-key'], undefined);
    }
    testMatch.same(
      requests.map(bodyOf).sort((a, b) => String(a['to']).localeCompare(String(b['to']))),
      ['+12025550142', '+447700900123'].map((to) => ({
        to,
        from: 'Velo',
        text: 'Your bike waits at the branch.',
        category: 'transactional',
        // Whole seconds; the tags are dropped.
        validity_period: 90,
        reference: 'R-1001',
        messaging_profile_id: 'smp_01krdgeqcxet5s7t44vh8rt9mg',
        options: { callback_url: 'https://velo.example/sms/bird' },
      })),
    );
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 2));
    assert.ok(sent.results.every((r) => /^sms_01krdgeqcxet5s7t44vh\d{6}$/.test(r.messageId ?? '')));
  });

  test('[sms-t1039] a template goes as a stored template with its parameters, without a category; no sender and no category leave both out', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: '+12025550100' });
    await sms.send({
      to: '+12025550142',
      template: { id: 'smt_01krdgeqcxet5s7t44vh8rt9mg', data: { code: '4821' } },
    });
    await sms.send({ to: '+12025550142', template: { id: 'smt_01krdgeqcxet5s7t44vh8rt9mg' } });
    const bare = SmsBird.named('bare')
      .configure({ apiKey: KEYS.apiKey, baseUrl: api.url() })
      .attach();
    await bare.connect();
    await bare.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(api.requests().length - before, 3);
    testMatch.same(api.requests().slice(before).map(bodyOf), [
      {
        to: '+12025550142',
        from: '+12025550100',
        template: { id: 'smt_01krdgeqcxet5s7t44vh8rt9mg', parameters: { code: '4821' } },
      },
      {
        to: '+12025550142',
        from: '+12025550100',
        template: { id: 'smt_01krdgeqcxet5s7t44vh8rt9mg' },
      },
      { to: '+12025550142', text: 'Hi' },
    ]);
  });

  test('[sms-t1040] refused before the call: a send time, a validity under 60 seconds or over 2 days; the limits go', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsBird['send']>[0]][] = [
      ['send-at', { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 60_000) }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: SMS_BIRD_MIN_VALIDITY_MS - 1 }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: SMS_BIRD_MAX_VALIDITY_MS + 1 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ to: '+12025550142', text: 'Hi', validityMs: SMS_BIRD_MIN_VALIDITY_MS });
    await sms.send({ to: '+12025550142', text: 'Hi', validityMs: SMS_BIRD_MAX_VALIDITY_MS });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => bodyOf(r)['validity_period']),
      [60, 172_800],
    );
  });

  test('[sms-t1041] a message answered as rejected is a refused result with the code of its last error, else its status', async () => {
    const sms = await connected();
    api.next.push({
      status: 202,
      body: {
        id: 'sms_1',
        status: 'rejected',
        last_error: { code: 'recipient_opted_out', description: 'fake' },
      },
    });
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    const refused = sent.results.find((r) => !r.isAccepted);
    assert.equal(refused?.reason, 'recipient_opted_out');
    assert.equal(refused.messageId, 'sms_1');
    api.next.push({ status: 202, body: { id: 'sms_2', status: 'failed' } });
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError, String(e));
    assert.equal(e.params['reason'], 'failed');
  });
});

describe('errors', () => {
  test('[sms-t1042] the codes of Bird first, then the status; the code is the reason; an answer without an id is a provider error', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(402, 'billing_error', 'E07001'), SmsQuotaError],
      [errorOf(402, 'billing_error', 'E07003'), SmsRejectedError],
      [errorOf(402, 'billing_error', 'E07012'), SmsAuthenticationError],
      [errorOf(503, 'service_unavailable_error', 'E12000'), SmsUnavailableError],
      [errorOf(422, 'validation_error', 'E12017'), SmsAuthenticationError],
      [errorOf(422, 'validation_error', 'E12056'), SmsAuthenticationError],
      [errorOf(422, 'delivery_error', 'E12087'), SmsInvalidNumberError],
      [errorOf(422, 'validation_error', 'E12088'), SmsAuthenticationError],
      [errorOf(422, 'validation_error', 'E12111'), SmsQuotaError],
      [errorOf(403, 'permission_error', 'E12138'), SmsAuthenticationError],
      [errorOf(403, 'permission_error', 'E12139'), SmsAuthenticationError],
      // By the status: a sender the destination country refuses, a text over 12 segments.
      [errorOf(422, 'validation_error', 'E12014'), SmsRejectedError],
      [errorOf(422, 'validation_error', 'E12001'), SmsRejectedError],
      [errorOf(422, 'delivery_error', 'E12077'), SmsRejectedError],
      [errorOf(401, 'auth_error', 'E02001'), SmsAuthenticationError],
      [errorOf(403, 'permission_error', 'E02002'), SmsAuthenticationError],
      [errorOf(429, 'rate_limit_error', 'E10001'), SmsQuotaError],
      [{ status: 500, body: '' }, SmsProviderError],
      [{ status: 503, body: '' }, SmsUnavailableError],
      [{ status: 504, body: '' }, SmsTimeoutError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    // A key of another region: fetch sends a 421 once more on a new connection (the Fetch
    // standard), and the region refuses it again.
    const misdirected = errorOf(421, 'misdirected_error', 'E01010', 'MisdirectedRequest');
    api.next.push(misdirected, misdirected);
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsAuthenticationError);
    assert.equal(api.next.length, 0);
    api.next.push(errorOf(402, 'billing_error', 'E07001'));
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsQuotaError);
    assert.equal(e.params['reason'], 'E07001');
    api.next.push({ status: 202, body: { status: 'accepted' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
    const down = SmsBird.named('down')
      .configure({ apiKey: KEYS.apiKey, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await down.connect();
    await assert.rejects(down.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t1043] the region of the key picks the host; the option wins; no key, a wrong region or a key without one stops the connect', async () => {
    attachFetch();
    const byKey = SmsBird.named('by-key').configure({ apiKey: KEYS.apiKey }).attach();
    await byKey.connect();
    assert.equal(byKey.native.baseUrl, 'https://eu1.platform.bird.com');
    const byOption = SmsBird.named('by-option')
      .configure({ apiKey: KEYS.apiKey, region: 'us1' })
      .attach();
    await byOption.connect();
    assert.equal(byOption.native.baseUrl, 'https://us1.platform.bird.com');

    const noKey = SmsBird.named('no-key').configure({ apiKey: ' ', baseUrl: api.url() }).attach();
    assert.equal(await testTool.rejectionCodeOf(noKey.connect()), 'leyyo.sms.bird.missing-api-key');
    const wrong = SmsBird.named('wrong')
      .configure({ apiKey: KEYS.apiKey, region: 'europe' })
      .attach();
    assert.equal(await testTool.rejectionCodeOf(wrong.connect()), 'leyyo.sms.bird.invalid-region');
    const legacy = SmsBird.named('legacy').configure({ apiKey: 'velo-access-key' }).attach();
    assert.equal(await testTool.rejectionCodeOf(legacy.connect()), 'leyyo.sms.bird.unknown-region');
    assert.equal(SMS_BIRD_CONFIG, 'leyyo.sms.bird.SmsBirdConfig');
    assert.equal(typeof SmsBirdConfig, 'function');
  });
});
