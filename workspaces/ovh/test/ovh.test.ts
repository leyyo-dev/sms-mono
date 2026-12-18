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
  SMS_OVH_BASE_URL,
  SMS_OVH_BASE_URLS,
  SMS_OVH_CONFIG,
  SMS_OVH_MAX_PARTS,
  SmsOvh,
  SmsOvhConfig,
  type SmsOvhOptions,
} from '@leyyo/sms-ovh';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf, bodyOf, CLOCK_OFFSET_S, errorOf, KEYS, signatureOf, timeOf } from './ovh-api.ts';

/** The receivers the fake lists as invalid in the next answers. */
let invalid: string[] = [];

const api = useFakeApi((request) => answerOf(request, api.delivered, invalid));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  invalid = [];
});

/** An OVHcloud connection to the fake (below `/1.0`, like the API), open. */
async function connected(extra: Partial<SmsOvhOptions> = {}): Promise<SmsOvh> {
  attachFetch();
  const sms = SmsOvh.configure({
    ...KEYS,
    baseUrl: `${api.url()}/1.0`,
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t734] one signed job to every recipient on the API clock; the ids of the valid receivers', async () => {
    const before = api.requests().length;
    const sms = await connected({ priority: 'high' });
    // Connect reads the clock, unsigned.
    const [clock] = api.requests().slice(before);
    assert.equal(clock?.method, 'GET');
    assert.equal(clock.path, '/1.0/auth/time');
    assert.equal(clock.headers['x-ovh-signature'], undefined);
    const soon = new Date(Date.now() + 90 * 60_000 + 30_000);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      sendAt: soon,
      validityMs: 90_500,
      reference: 'R1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before + 1);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, `/1.0/sms/${KEYS.serviceName}/jobs`);
    assert.equal(request.headers['x-ovh-application'], KEYS.applicationKey);
    assert.equal(request.headers['x-ovh-consumer'], KEYS.consumerKey);
    assert.equal(request.headers['x-ovh-signature'], signatureOf(request, api.url()));
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    // The timestamp follows the API's clock, an hour ahead of the tests'.
    const skew = Number(request.headers['x-ovh-timestamp']) - Math.floor(Date.now() / 1000);
    assert.ok(Math.abs(skew - CLOCK_OFFSET_S) <= 2, String(skew));
    testMatch.same(bodyOf(request), {
      charset: 'UTF-8',
      message: 'Your bike waits at the branch.',
      receivers: ['+12025550142', '+447700900123'],
      sender: 'Velo',
      noStopClause: true,
      priority: 'high',
      // Minutes, rounded up.
      differedPeriod: 91,
      validityPeriod: 2,
      tag: 'R1001',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 1 && /^\d+$/.test(r.messageId ?? '')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t735] an SMS user, a region, commercial and the reply number: only the given fields', async () => {
    const before = api.requests().length;
    const sms = await connected({
      from: undefined,
      login: 'velo user',
      isCommercial: true,
      canReply: true,
    });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const [, request] = api.requests().slice(before);
    assert.equal(request?.path, `/1.0/sms/${KEYS.serviceName}/users/velo%20user/jobs`);
    assert.equal(request.headers['x-ovh-signature'], signatureOf(request, api.url()));
    testMatch.same(bodyOf(request), {
      charset: 'UTF-8',
      message: 'Hi',
      receivers: ['+12025550142'],
      senderForResponse: true,
      noStopClause: false,
    });
  });

  test('[sms-t736] an invalid receiver is a refused result; every receiver invalid fails as an invalid number', async () => {
    const sms = await connected();
    invalid = ['+12025550142'];
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    testMatch.same(sent.accepted, ['+447700900123']);
    testMatch.same(sent.refused, ['+12025550142']);
    assert.equal(sent.results[0]?.reason, 'invalid-receiver');
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsInvalidNumberError, String(e));
    assert.equal(e.params['reason'], 'invalid-receiver');
  });

  test('[sms-t737] refused before the call: a template, a number or a sign as sender, a long text', async () => {
    const sms = await connected();
    const commercial = SmsOvh.named('commercial')
      .configure({ ...KEYS, baseUrl: `${api.url()}/1.0`, isCommercial: true })
      .attach();
    await commercial.connect();
    const before = api.requests().length;
    const cases: [string, SmsOvh, Parameters<SmsOvh['send']>[0]][] = [
      ['template', sms, { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['from', sms, { to: '+12025550142', text: 'Hi', from: '+12025550100' }],
      ['from', sms, { to: '+12025550142', text: 'Hi', from: '12345' }],
      ['from', sms, { to: '+12025550142', text: 'Hi', from: 'Velo Bike' }],
      // 7 parts of 153 GSM-7 characters.
      ['text', sms, { to: '+12025550142', text: 'a'.repeat(153 * SMS_OVH_MAX_PARTS + 1) }],
      // 6 parts, but not with the 11 characters of the STOP clause.
      ['text', commercial, { to: '+12025550142', text: 'a'.repeat(153 * SMS_OVH_MAX_PARTS - 10) }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    // Six full parts go without the STOP clause.
    const sent = await sms.send({ to: '+12025550142', text: 'a'.repeat(153 * SMS_OVH_MAX_PARTS) });
    assert.equal(sent.results[0]?.segments, SMS_OVH_MAX_PARTS);
  });
});

describe('errors', () => {
  test('[sms-t738] the errorCode of OVHcloud first, then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(400, 'INVALID_SIGNATURE'), SmsAuthenticationError],
      [errorOf(400, 'INVALID_HEADER'), SmsAuthenticationError],
      [errorOf(403, 'INVALID_KEY'), SmsAuthenticationError],
      [errorOf(403, 'INVALID_CREDENTIAL'), SmsAuthenticationError],
      [errorOf(403, 'NOT_CREDENTIAL'), SmsAuthenticationError],
      [errorOf(403, 'NOT_GRANTED_CALL'), SmsAuthenticationError],
      [errorOf(403, 'FORBIDDEN'), SmsAuthenticationError],
      [errorOf(400), SmsRejectedError],
      [errorOf(401), SmsAuthenticationError],
      [errorOf(404), SmsRejectedError],
      [errorOf(429), SmsQuotaError],
      [errorOf(500), SmsProviderError],
      [errorOf(503), SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    api.next.push(errorOf(403, 'NOT_GRANTED_CALL'));
    const denied = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(denied instanceof SmsAuthenticationError);
    assert.equal(denied.params['reason'], 'NOT_GRANTED_CALL');
    api.next.push({ status: 200, body: { totalCreditsRemoved: 1 } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t739] a server nothing listens on fails the connect as unavailable', async () => {
    attachFetch();
    const sms = SmsOvh.named('nothing')
      .configure({ ...KEYS, baseUrl: 'http://127.0.0.1:9/1.0' })
      .attach();
    await assert.rejects(sms.connect(), SmsUnavailableError);
  });

  test('[sms-t740] no keys or no service name stops the connect', async () => {
    attachFetch();
    const noSecret = SmsOvh.named('no-secret')
      .configure({ ...KEYS, baseUrl: api.url(), applicationSecret: '' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noSecret.connect()),
      'leyyo.sms.ovh.missing-credentials',
    );
    const noService = SmsOvh.named('no-service')
      .configure({ ...KEYS, baseUrl: api.url(), serviceName: '' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noService.connect()),
      'leyyo.sms.ovh.missing-service-name',
    );
  });
});

describe('ping', () => {
  test('[sms-t741] ping reads the clock again, unsigned', async () => {
    const sms = await connected();
    const before = api.requests().length;
    api.next.push(timeOf());
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/1.0/auth/time');
    assert.equal(request.headers['x-ovh-signature'], undefined);
  });
});

describe('package', () => {
  test('[sms-t742] the config and the addresses of the regions', () => {
    assert.equal(SMS_OVH_CONFIG, 'leyyo.sms.ovh.SmsOvhConfig');
    assert.equal(typeof SmsOvhConfig, 'function');
    assert.equal(SMS_OVH_BASE_URL, 'https://eu.api.ovh.com/1.0');
    testMatch.same(SMS_OVH_BASE_URLS, {
      eu: 'https://eu.api.ovh.com/1.0',
      ca: 'https://ca.api.ovh.com/1.0',
      us: 'https://api.us.ovhcloud.com/1.0',
    });
  });
});
