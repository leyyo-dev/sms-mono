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
  SMS_BANDWIDTH_BASE_URL,
  SMS_BANDWIDTH_CONFIG,
  SMS_BANDWIDTH_MAX_TEXT,
  SMS_BANDWIDTH_TOKEN_URL,
  SmsBandwidth,
  SmsBandwidthConfig,
  type SmsBandwidthOptions,
} from '@leyyo/sms-bandwidth';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, SEND_PATH, sentOf, TOKEN_PATH, tokenOf } from './bandwidth-api.ts';

const api = useFakeApi(() => sentOf(api.delivered, 2));
const auth = useFakeApi(() => tokenOf('velo-oauth'));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  auth.next.length = 0;
});

/** A Bandwidth connection to the fakes, open. */
async function connected(extra: Partial<SmsBandwidthOptions> = {}): Promise<SmsBandwidth> {
  attachFetch();
  const sms = SmsBandwidth.configure({
    ...KEYS,
    baseUrl: api.url(),
    tokenUrl: `${auth.url()}${TOKEN_PATH}`,
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t830] one JSON body per recipient, the OAuth 2.0 token as Bearer; the id and segments per result', async () => {
    const before = api.requests().length;
    const grants = auth.requests().length;
    const sms = await connected({ priority: 'high' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    assert.equal(auth.requests().length, grants);
    const start = Date.now();
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      validityMs: 60 * 60 * 1000,
      reference: 'R-1001',
      tags: ['rental'],
    });
    await sms.send({ to: '+12025550143', text: 'Hi' });
    // One token for every send.
    const [grant, ...more] = auth.requests().slice(grants);
    assert.equal(more.length, 0);
    const basic = Buffer.from(`${KEYS.clientId}:${KEYS.clientSecret}`).toString('base64');
    assert.equal(grant?.method, 'POST');
    assert.equal(grant.path, TOKEN_PATH);
    assert.equal(grant.headers.authorization, `Basic ${basic}`);
    assert.equal(new URLSearchParams(grant.text).get('grant_type'), 'client_credentials');
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 3);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, SEND_PATH);
    assert.equal(first.headers.authorization, 'Bearer velo-oauth');
    assert.equal(first.headers['correlation-id'], undefined);
    const bodies = requests
      .slice(0, 2)
      .map((r) => bodyOf(r))
      .sort((a, b) => String(a['to']).localeCompare(String(b['to'])));
    const expiration = Date.parse(String(bodies[0]?.['expiration']));
    assert.ok(expiration >= start + 3_600_000 && expiration <= Date.now() + 3_600_000);
    testMatch.same(bodies[0], {
      applicationId: KEYS.applicationId,
      to: ['+12025550142'],
      from: '+12025550100',
      text: 'Your bike waits at the branch.',
      tag: 'R-1001',
      priority: 'high',
      expiration: bodies[0]?.['expiration'],
    });
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('1589228')));
    testMatch.same(bodyOf(requests[2] ?? assert.fail('no request')), {
      applicationId: KEYS.applicationId,
      to: ['+12025550143'],
      from: '+12025550100',
      text: 'Hi',
      priority: 'high',
    });
  });

  test('[sms-t831] refused before the call: no sender, a template, a schedule, a long text or reference', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const base = { from: '+12025550100', to: '+12025550142' };
    const cases: [string, Parameters<SmsBandwidth['send']>[0]][] = [
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['template', { ...base, template: { id: 'rental' } }],
      ['send-at', { ...base, text: 'Hi', sendAt: new Date(Date.now() + 3_600_000) }],
      ['text', { ...base, text: 'a'.repeat(SMS_BANDWIDTH_MAX_TEXT + 1) }],
      ['reference', { ...base, text: 'Hi', reference: 'r'.repeat(1025) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t832] a number Bandwidth refuses is a refused result with the error type; the others are sent', async () => {
    const sms = await connected();
    api.next.push(
      errorOf(400, 'request-validation', [
        { fieldName: 'to', description: "'+1' must be a valid E164 telephone number" },
      ]),
    );
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'request-validation' },
    );
  });
});

describe('errors', () => {
  test('[sms-t833] the error type of Bandwidth first, then the status; the token endpoint too', async () => {
    const sms = await connected();
    const cases: [number, string, SmsErrorClass][] = [
      [401, 'unauthorized', SmsAuthenticationError],
      [403, 'forbidden', SmsAuthenticationError],
      [429, 'max-message-queue-size-exceeded', SmsQuotaError],
      [415, 'unsupported-content-type', SmsProviderError],
      [400, 'request-validation', SmsRejectedError],
      [404, 'not-found', SmsRejectedError],
      [500, 'internal-server-error', SmsProviderError],
      [503, 'service-unavailable', SmsUnavailableError],
      [504, 'gateway-timeout', SmsTimeoutError],
    ];
    for (const [status, type, cls] of cases) {
      api.next.push(errorOf(status, type));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${type}: ${String(e)}`);
    }
    api.next.push(
      errorOf(400, 'request-validation', [{ fieldName: 'to', description: 'invalid' }]),
    );
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsInvalidNumberError);
    api.next.push({ status: 202, body: { segmentCount: 1 } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
    // A fresh connection asks for its own token: refused credentials.
    const other = SmsBandwidth.named('wrong')
      .configure({
        ...KEYS,
        clientSecret: 'wrong',
        baseUrl: api.url(),
        tokenUrl: `${auth.url()}${TOKEN_PATH}`,
        from: '+12025550100',
      })
      .attach();
    await other.connect();
    auth.next.push({ status: 401, body: { error: 'invalid_client' } });
    await assert.rejects(other.send({ to: '+12025550142', text: 'Hi' }), SmsAuthenticationError);
  });

  test('[sms-t834] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t835] no client credentials, account or application stop the connect', async () => {
    attachFetch();
    const cases: [string, Partial<SmsBandwidthOptions>, string][] = [
      ['a', { clientId: '' }, 'leyyo.sms.bandwidth.missing-credentials'],
      ['b', { clientSecret: '' }, 'leyyo.sms.bandwidth.missing-credentials'],
      ['c', { accountId: '' }, 'leyyo.sms.bandwidth.missing-application'],
      ['d', { applicationId: '' }, 'leyyo.sms.bandwidth.missing-application'],
    ];
    for (const [name, extra, code] of cases) {
      const sms = SmsBandwidth.named(name)
        .configure({ ...KEYS, ...extra })
        .attach();
      assert.equal(await testTool.rejectionCodeOf(sms.connect()), code, name);
    }
  });
});

describe('package', () => {
  test('[sms-t836] the config, the default addresses and the text limit', () => {
    assert.equal(SMS_BANDWIDTH_CONFIG, 'leyyo.sms.bandwidth.SmsBandwidthConfig');
    assert.equal(SMS_BANDWIDTH_BASE_URL, 'https://messaging.bandwidth.com');
    assert.equal(SMS_BANDWIDTH_TOKEN_URL, 'https://api.bandwidth.com/api/v1/oauth2/token');
    assert.equal(SMS_BANDWIDTH_MAX_TEXT, 2048);
    assert.equal(typeof SmsBandwidthConfig, 'function');
  });
});
