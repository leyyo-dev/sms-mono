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
  SMS_BULKSMSNIGERIA_BASE_URL,
  SMS_BULKSMSNIGERIA_CONFIG,
  SMS_BULKSMSNIGERIA_MAX_CHARS,
  SmsBulksmsnigeria,
  SmsBulksmsnigeriaConfig,
  type SmsBulksmsnigeriaOptions,
} from '@leyyo/sms-bulksmsnigeria';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { balanceOf, bodyOf, errorOf, KEYS, sentOf } from './bulksmsnigeria-api.ts';

const api = useFakeApi((request) =>
  request.method === 'GET' ? balanceOf() : sentOf(api.delivered),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A BulkSMSNigeria connection to the fake, open. */
async function connected(
  extra: Partial<SmsBulksmsnigeriaOptions> = {},
): Promise<SmsBulksmsnigeria> {
  attachFetch();
  const sms = SmsBulksmsnigeria.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t906] one JSON call for every recipient, the token as Bearer; the message id of the send', async () => {
    const before = api.requests().length;
    const sms = await connected({
      gateway: 'corporate',
      callbackUrl: 'https://velo.example/sms/bsng?secret=k',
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
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/api/v2/sms');
    assert.equal(request.headers.authorization, `Bearer ${KEYS.apiToken}`);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(bodyOf(request), {
      from: 'Velo',
      to: '12025550142,447700900123',
      body: 'Your bike waits at the branch.',
      gateway: 'corporate',
      callback_url: 'https://velo.example/sms/bsng?secret=k',
      customer_reference: 'R-1001',
    });
    assert.ok(sent.messageId.startsWith('7f0c2a5e-'));
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.messageId === undefined && r.segments === 1));
  });

  test('[sms-t907] a text that needs UCS-2 goes with unicode: true', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: '+12025550142', text: 'Gülümse 😀' });
    const [request] = api.requests().slice(before);
    testMatch.like(bodyOf(request ?? assert.fail('no request')), { unicode: true });
  });

  test('[sms-t908] refused before the call: a template, a validity, a send time, a long text, no sender, a long numeric sender', async () => {
    const sms = await connected();
    const none = SmsBulksmsnigeria.named('none')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await none.connect();
    const before = api.requests().length;
    const cases: [SmsBulksmsnigeria, string, Parameters<SmsBulksmsnigeria['send']>[0]][] = [
      [sms, 'template', { to: '+12025550142', template: { id: 'rental' } }],
      [sms, 'validity', { to: '+12025550142', text: 'Hi', validityMs: 60_000 }],
      [
        sms,
        'send-at',
        { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 3_600_000) },
      ],
      [sms, 'text', { to: '+12025550142', text: 'a'.repeat(SMS_BULKSMSNIGERIA_MAX_CHARS + 1) }],
      [none, 'from', { to: '+12025550142', text: 'Hi' }],
      [sms, 'from', { to: '+12025550142', text: 'Hi', from: '+447700900123' }],
    ];
    for (const [connection, field, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t909] a skipped recipient is a refused result; when every one is skipped the send is rejected', async () => {
    const sms = await connected();
    api.next.push(sentOf(1, { skipped_recipients: ['447700900123'] }));
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.deepEqual(sent.accepted, ['+12025550142']);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { to: '+447700900123', reason: 'skipped' },
    );
    api.next.push(sentOf(2, { skipped_recipients: [{ recipient: '12025550142' }] }));
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsRejectedError);
  });
});

describe('errors', () => {
  test('[sms-t910] the BSNG codes first, then the status; also inside a 200; the code is the reason', async () => {
    const sms = await connected();
    const cases: [number, string, SmsErrorClass][] = [
      [401, 'BSNG-1000', SmsAuthenticationError],
      [401, 'BSNG-1001', SmsAuthenticationError],
      [403, 'BSNG-1003', SmsAuthenticationError],
      [422, 'BSNG-2001', SmsInvalidNumberError],
      [422, 'BSNG-2006', SmsInvalidNumberError],
      [422, 'BSNG-2002', SmsRejectedError],
      [403, 'BSNG-2011', SmsRejectedError],
      [409, 'BSNG-2012', SmsRejectedError],
      [422, 'BSNG-2013', SmsRejectedError],
      [402, 'BSNG-3000', SmsQuotaError],
      [429, 'BSNG-4003', SmsQuotaError],
      [503, 'BSNG-4001', SmsUnavailableError],
      [500, 'BSNG-5000', SmsProviderError],
      [503, 'BSNG-9999', SmsUnavailableError],
      [504, 'BSNG-9999', SmsTimeoutError],
      [400, 'BSNG-9999', SmsRejectedError],
      [500, 'BSNG-9999', SmsProviderError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${code}: ${String(e)}`);
    }
    api.next.push(errorOf(409, 'BSNG-2012', 'Duplicate message'));
    const duplicate = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(duplicate instanceof SmsRejectedError);
    assert.equal(duplicate.params['reason'], 'BSNG-2012');
    api.next.push(errorOf(200, 'BSNG-3000'));
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsQuotaError);
    api.next.push({ status: 200, body: { status: 'success', code: 'BSNG-0000', data: {} } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t911] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t912] no API token stops the connect', async () => {
    attachFetch();
    const none = SmsBulksmsnigeria.named('none').configure({ apiToken: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.bulksmsnigeria.missing-credentials',
    );
  });

  test('[sms-t913] ping reads the balance with the token; a refused token fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/api/v2/balance');
    assert.equal(request.headers.authorization, `Bearer ${KEYS.apiToken}`);
    api.next.push(errorOf(401, 'BSNG-1000'));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push(errorOf(200, 'BSNG-1001'));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t914] the config, the default address and the longest text', () => {
    assert.equal(SMS_BULKSMSNIGERIA_CONFIG, 'leyyo.sms.bulksmsnigeria.SmsBulksmsnigeriaConfig');
    assert.equal(SMS_BULKSMSNIGERIA_BASE_URL, 'https://www.bulksmsnigeria.com');
    assert.equal(SMS_BULKSMSNIGERIA_MAX_CHARS, 1530);
    assert.equal(typeof SmsBulksmsnigeriaConfig, 'function');
  });
});
