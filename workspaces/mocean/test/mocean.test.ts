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
  SMS_MOCEAN_BASE_URL,
  SMS_MOCEAN_CONFIG,
  SMS_MOCEAN_MAX_RECIPIENTS,
  SmsMocean,
  SmsMoceanConfig,
  type SmsMoceanOptions,
} from '@leyyo/sms-mocean';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { balanceOf, errorOf, formOf, KEYS, sentOf, TOKEN } from './mocean-api.ts';

const api = useFakeApi((request) =>
  request.method === 'GET' ? balanceOf() : sentOf(request, api.delivered),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A MoceanSMS connection to the fake, open. */
async function connected(extra: Partial<SmsMoceanOptions> = {}, name = 'main'): Promise<SmsMocean> {
  attachFetch();
  const sms = SmsMocean.named(name)
    .configure({ ...TOKEN, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t693] one form to every recipient, the token as Bearer; an id per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected({ notifyUrl: 'https://velo.example/dlr?secret=s3cret' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/rest/2/sms');
    assert.equal(request.headers.authorization, `Bearer ${TOKEN.apiToken}`);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(formOf(request), {
      'mocean-from': 'Velo',
      'mocean-to': '12025550142,447700900123',
      'mocean-text': 'Your bike waits at the branch.',
      'mocean-charset': 'UTF-8',
      'mocean-dlr-mask': '1',
      'mocean-dlr-url': 'https://velo.example/dlr?secret=s3cret',
      'mocean-resp-format': 'JSON',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.messageId?.startsWith('cust')));
    assert.notEqual(sent.results[0]?.messageId, sent.results[1]?.messageId);
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[sms-t694] the key and secret in the form, no Authorization; a phone sender, the schedule in Malaysia time, the validity in seconds', async () => {
    const before = api.requests().length;
    const sms = await connected({ apiToken: undefined, ...KEYS, from: '+12025550100' });
    // On a whole second; Malaysia is GMT+8 all year.
    const sendAt = new Date(Math.floor(Date.now() / 1000) * 1000 + 24 * 3_600_000);
    await sms.send({ to: '+12025550142', text: 'Hi', sendAt, validityMs: 90_500 });
    const [request] = api.requests().slice(before);
    assert.ok(request !== undefined);
    assert.equal(request.headers.authorization, undefined);
    assert.equal([...request.query.keys()].length, 0);
    const malaysia = new Date(sendAt.getTime() + 8 * 3_600_000).toISOString();
    testMatch.same(formOf(request), {
      'mocean-api-key': KEYS.apiKey,
      'mocean-api-secret': KEYS.apiSecret,
      'mocean-from': '12025550100',
      'mocean-to': '12025550142',
      'mocean-text': 'Hi',
      'mocean-charset': 'UTF-8',
      // Seconds, rounded up.
      'mocean-validity': '91',
      'mocean-schedule': `${malaysia.slice(0, 10)} ${malaysia.slice(11, 19)}`,
      'mocean-resp-format': 'JSON',
    });
  });

  test('[sms-t695] a recipient with a non-zero status is a refused result; the others are sent', async () => {
    const sms = await connected();
    api.next.push({
      status: 202,
      body: {
        messages: [
          { status: 0, receiver: '12025550142', msgid: 'cust1' },
          { status: 5, receiver: '447700900123', err_msg: 'blacklisted' },
        ],
      },
    });
    const sent = await sms.send({ to: ['+447700900123', '+12025550142'], text: 'Hi' });
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+447700900123']);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'mocean-status-5' },
    );
    assert.equal(sent.results.find((r) => r.isAccepted)?.messageId, 'cust1');
  });

  test('[sms-t696] refused before the call: no sender, a template, too many recipients', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_MOCEAN_MAX_RECIPIENTS + 1 },
      (_, i) => `+${String(12025550000 + i)}`,
    );
    const cases: [string, Parameters<SmsMocean['send']>[0]][] = [
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['template', { from: 'Velo', to: '+12025550142', template: { id: 'rental' } }],
      ['to', { from: 'Velo', to: many, text: 'Hi' }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t697] ping reads the balance with the token; with the key and secret it makes no call', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/rest/2/account/balance');
    assert.equal(request.query.get('mocean-resp-format'), 'JSON');
    assert.equal(request.headers.authorization, `Bearer ${TOKEN.apiToken}`);
    api.next.push({ status: 200, body: { status: 1, err_msg: 'Authorization failed' } });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 401, body: { status: 1, err_msg: 'Authorization failed' } });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    const keyed = await connected({ apiToken: undefined, ...KEYS }, 'keyed');
    const after = api.requests().length;
    await keyed.ping();
    assert.equal(api.requests().length, after);
  });
});

describe('errors', () => {
  test('[sms-t698] every status of the answer', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [1, SmsAuthenticationError],
      [2, SmsQuotaError],
      [4, SmsAuthenticationError],
      [5, SmsRejectedError],
      [6, SmsInvalidNumberError],
      [8, SmsAuthenticationError],
      [9, SmsRejectedError],
      [17, SmsRejectedError],
      [19, SmsRejectedError],
      [24, SmsProviderError],
      [26, SmsRejectedError],
      [27, SmsRejectedError],
      [28, SmsInvalidNumberError],
      [29, SmsRejectedError],
      [32, SmsQuotaError],
      [37, SmsRejectedError],
      [40, SmsUnavailableError],
      [43, SmsQuotaError],
      [44, SmsAuthenticationError],
      [45, SmsProviderError],
      [48, SmsAuthenticationError],
      [49, SmsAuthenticationError],
      [50, SmsRejectedError],
      [65, SmsInvalidNumberError],
      [69, SmsRejectedError],
      [73, SmsRejectedError],
      [99, SmsRejectedError],
    ];
    for (const [status, cls] of cases) {
      api.next.push(errorOf(status));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)}: ${String(e)}`);
      assert.equal(e.params['reason'], `mocean-status-${String(status)}`);
    }
  });

  test('[sms-t699] the status in an error answer first, then the HTTP status; an answer without entries is a provider error', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [errorOf(1, 401), SmsAuthenticationError],
      [errorOf(2, 400), SmsQuotaError],
      [errorOf(28, 400), SmsInvalidNumberError],
      [{ status: 401, body: 'Unauthorized' }, SmsAuthenticationError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 400, body: { error: 'bad request' } }, SmsRejectedError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError],
      [{ status: 202, body: { messages: [] } }, SmsProviderError],
      [
        { status: 202, headers: { 'content-type': 'text/html' }, body: '<html></html>' },
        SmsProviderError,
      ],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    // A JSON answer with a text content type is read too.
    api.next.push({
      status: 202,
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ messages: [{ status: 0, receiver: '12025550142', msgid: 'cust7' }] }),
    });
    const sent = await sms.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(sent.messageId, 'cust7');
  });

  test('[sms-t700] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t701] no credentials, or a token with a key, stop the connect', async () => {
    attachFetch();
    const cases: [string, Partial<SmsMoceanOptions>][] = [
      ['leyyo.sms.mocean.missing-credentials', {}],
      ['leyyo.sms.mocean.missing-credentials', { apiKey: KEYS.apiKey }],
      ['leyyo.sms.mocean.missing-credentials', { apiToken: '' }],
      ['leyyo.sms.mocean.two-credentials', { ...TOKEN, apiKey: KEYS.apiKey }],
    ];
    for (const [index, [code, options]] of cases.entries()) {
      const sms = SmsMocean.named(`c${String(index)}`)
        .configure(options)
        .attach();
      assert.equal(await testTool.rejectionCodeOf(sms.connect()), code);
    }
  });
});

describe('package', () => {
  test('[sms-t706] the config, the address and the recipient limit', () => {
    assert.equal(SMS_MOCEAN_CONFIG, 'leyyo.sms.mocean.SmsMoceanConfig');
    assert.equal(SMS_MOCEAN_BASE_URL, 'https://rest.moceanapi.com');
    assert.equal(SMS_MOCEAN_MAX_RECIPIENTS, 500);
    assert.equal(typeof SmsMoceanConfig, 'function');
  });
});
