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
  SMS_SINCH_BASE_URL,
  SMS_SINCH_BASE_URLS,
  SMS_SINCH_CONFIG,
  SMS_SINCH_OAUTH_BASE_URLS,
  SMS_SINCH_TOKEN_URL,
  SmsSinch,
  SmsSinchConfig,
  type SmsSinchOptions,
} from '@leyyo/sms-sinch';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { ACCESS_KEY, errorOf, KEYS, sentOf, tokenOf } from './sinch-api.ts';

const api = useFakeApi((request) =>
  request.path === '/oauth2/token' ? tokenOf('velo-oauth') : sentOf(api.delivered),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Sinch connection to the fake, open. */
async function connected(extra: Partial<SmsSinchOptions> = {}): Promise<SmsSinch> {
  attachFetch();
  const sms = SmsSinch.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t201] one batch for every recipient, the API token as Bearer; the batch id', async () => {
    const before = api.requests().length;
    const sms = await connected({
      deliveryReport: 'per_recipient',
      callbackUrl: 'https://velo.example/sms',
      maxParts: 3,
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sendAt = new Date(Date.now() + 60 * 60 * 1000);
    const sent = await sms.send({
      to: ['+12025550142', '+15145550142'],
      text: 'Your bike waits at the branch.',
      sendAt,
      validityMs: 90_000,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, `/xms/v1/${KEYS.servicePlanId}/batches`);
    assert.equal(request.headers.authorization, `Bearer ${KEYS.apiToken}`);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(request.body, {
      from: '+12025550100',
      to: ['+12025550142', '+15145550142'],
      body: 'Your bike waits at the branch.',
      type: 'mt_text',
      delivery_report: 'per_recipient',
      send_at: sendAt.toISOString(),
      // The validity counts from the send time.
      expire_at: new Date(sendAt.getTime() + 90_000).toISOString(),
      callback_url: 'https://velo.example/sms',
      client_reference: 'R-1001',
      max_number_of_message_parts: 3,
    });
    testMatch.same(sent.accepted, ['+12025550142', '+15145550142']);
    assert.ok(sent.messageId.startsWith('01FC66621'));
    // No message id per recipient; the parts are the base's count.
    assert.ok(sent.results.every((r) => r.messageId === undefined && r.segments === 1));
  });

  test('[sms-t202] without a sender, the plan default originator; only the given fields', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: undefined });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const [request] = api.requests().slice(before);
    assert.equal(request?.path, `/xms/v1/${KEYS.servicePlanId}/batches`);
    testMatch.same(request.body, { to: ['+12025550142'], body: 'Hi', type: 'mt_text' });
  });

  test('[sms-t203] an access key: its OAuth 2.0 token as Bearer, the project in the URL', async () => {
    const before = api.requests().length;
    const sms = await connected({
      servicePlanId: undefined,
      apiToken: undefined,
      ...ACCESS_KEY,
      region: 'eu',
      tokenUrl: `${api.url()}/oauth2/token`,
    });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    await sms.send({ to: '+15145550142', text: 'Hi' });
    const requests = api.requests().slice(before);
    // One token for both sends.
    testMatch.same(
      requests.map((r) => r.path),
      [
        '/oauth2/token',
        `/xms/v1/${ACCESS_KEY.projectId}/batches`,
        `/xms/v1/${ACCESS_KEY.projectId}/batches`,
      ],
    );
    const [grant, batch] = requests;
    const basic = Buffer.from(`${ACCESS_KEY.keyId}:${ACCESS_KEY.keySecret}`).toString('base64');
    assert.equal(grant?.headers.authorization, `Basic ${basic}`);
    assert.equal(new URLSearchParams(grant.text).get('grant_type'), 'client_credentials');
    assert.equal(batch?.headers.authorization, 'Bearer velo-oauth');
  });

  test('[sms-t204] refused before the call: a template, too many recipients, a long text or validity', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from({ length: 1001 }, (_, i) => `+1202555${String(i).padStart(4, '0')}`);
    const cases: [string, Parameters<SmsSinch['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['to', { to: many, text: 'Hi' }],
      ['text', { to: '+12025550142', text: 'a'.repeat(2001) }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 3 * 24 * 3_600_000 + 1 }],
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
  test('[sms-t205] the codes of Sinch first, then the status', async () => {
    const sms = await connected();
    const cases: [number, string | undefined, SmsErrorClass][] = [
      [400, 'syntax_constraint_violation', SmsRejectedError],
      [400, 'syntax_invalid_json', SmsRejectedError],
      [400, 'syntax_invalid_parameter_format', SmsRejectedError],
      [403, 'blocked_account', SmsAuthenticationError],
      [403, 'illegal_number_type', SmsInvalidNumberError],
      [403, 'missing_callback_url', SmsRejectedError],
      [403, 'unknown_group', SmsRejectedError],
      [401, undefined, SmsAuthenticationError],
      [403, 'velo_unknown', SmsAuthenticationError],
      [404, undefined, SmsRejectedError],
      [429, undefined, SmsQuotaError],
      [500, undefined, SmsProviderError],
      [503, undefined, SmsUnavailableError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${String(code)}: ${String(e)}`);
    }
    api.next.push({ status: 201, body: { type: 'mt_text' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t206] a refused access key is an authentication error', async () => {
    const sms = await connected({
      servicePlanId: undefined,
      apiToken: undefined,
      ...ACCESS_KEY,
      tokenUrl: `${api.url()}/oauth2/token`,
    });
    api.next.push({ status: 401, body: { error: 'invalid_client' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsAuthenticationError);
  });

  test('[sms-t1119] a token endpoint that is down leaves the recipients unsent, in both APIs', async () => {
    for (const more of [{}, { api: 'conversation' as const, appId: 'velo-app' }]) {
      const sms = await connected({
        servicePlanId: undefined,
        apiToken: undefined,
        ...ACCESS_KEY,
        ...more,
        tokenUrl: `${api.url()}/oauth2/token`,
      });
      api.next.push({ status: 503, body: { error: 'temporarily_unavailable' } });
      const error = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(error instanceof SmsUnavailableError);
      testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
      smses.$testReset();
    }
  });

  test('[sms-t207] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t208] no credentials or a wrong region stops the connect', async () => {
    attachFetch();
    const none = SmsSinch.named('none').configure({ servicePlanId: 'velo-plan' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.sinch.missing-credentials',
    );
    const wrong = SmsSinch.named('wrong')
      .configure({ ...KEYS, region: 'xx' as 'us' })
      .attach();
    assert.equal(await testTool.rejectionCodeOf(wrong.connect()), 'leyyo.sms.sinch.invalid-region');
    // OAuth 2.0 only in the US and Europe.
    const oauth = SmsSinch.named('oauth')
      .configure({ ...ACCESS_KEY, region: 'au' })
      .attach();
    assert.equal(await testTool.rejectionCodeOf(oauth.connect()), 'leyyo.sms.sinch.invalid-region');
  });
});

describe('package', () => {
  test('[sms-t209] the config and the addresses', () => {
    assert.equal(SMS_SINCH_CONFIG, 'leyyo.sms.sinch.SmsSinchConfig');
    assert.equal(SMS_SINCH_BASE_URL, 'https://us.sms.api.sinch.com');
    testMatch.same(Object.keys(SMS_SINCH_BASE_URLS), ['us', 'eu', 'au', 'br', 'ca']);
    assert.equal(SMS_SINCH_BASE_URLS.eu, 'https://eu.sms.api.sinch.com');
    assert.equal(SMS_SINCH_OAUTH_BASE_URLS.us, 'https://zt.us.sms.api.sinch.com');
    assert.equal(SMS_SINCH_TOKEN_URL, 'https://auth.sinch.com/oauth2/token');
    assert.equal(typeof SmsSinchConfig, 'function');
  });
});
