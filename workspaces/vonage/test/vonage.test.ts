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
  SMS_VONAGE_BASE_URL,
  SMS_VONAGE_CONFIG,
  SmsVonage,
  SmsVonageConfig,
  type SmsVonageOptions,
} from '@leyyo/sms-vonage';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, formOf, KEYS, sentOf } from './vonage-api.ts';

const api = useFakeApi(() => sentOf(api.delivered, 2));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Vonage connection to the fake, open. */
async function connected(extra: Partial<SmsVonageOptions> = {}): Promise<SmsVonage> {
  attachFetch();
  const sms = SmsVonage.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t249] one form per recipient, Basic of the key; the first id and the parts per result', async () => {
    const before = api.requests().length;
    const sms = await connected({
      callback: 'https://velo.example/dlr',
      statusReportReq: true,
      messageClass: 1,
      accountRef: 'velo-sub',
      entityId: '1101',
      contentId: '1107',
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+15145550142'],
      text: 'Your bike waits at the branch.',
      validityMs: 90_000,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, '/sms/json');
    const basic = Buffer.from(`${KEYS.apiKey}:${KEYS.apiSecret}`).toString('base64');
    assert.equal(first.headers.authorization, `Basic ${basic}`);
    assert.equal(first.headers['correlation-id'], undefined);
    const forms = requests
      .map((r) => formOf(r))
      .sort((a, b) => (a['to'] ?? '').localeCompare(b['to'] ?? ''));
    testMatch.same(forms[0], {
      from: '12025550100',
      to: '12025550142',
      text: 'Your bike waits at the branch.',
      type: 'text',
      ttl: '90000',
      'client-ref': 'R-1001',
      callback: 'https://velo.example/dlr',
      'status-report-req': 'true',
      'message-class': '1',
      'account-ref': 'velo-sub',
      'entity-id': '1101',
      'content-id': '1107',
    });
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+15145550142']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.endsWith('-0')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t250] a non-GSM text is unicode; a sender id is sent as it is; a long reference is dropped', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: 'Velo' });
    await sms.send({
      to: '+447700900123',
      text: 'Bisikletiniz şubede sizi bekliyor.',
      reference: 'R'.repeat(101),
    });
    const [request] = api.requests().slice(before);
    testMatch.same(formOf(request ?? assert.fail('no request')), {
      from: 'Velo',
      to: '447700900123',
      text: 'Bisikletiniz şubede sizi bekliyor.',
      type: 'unicode',
    });
  });

  test('[sms-t324] the key and secret go only in the Authorization header, never in the body or the query', async () => {
    const before = api.requests().length;
    const sms = await connected();
    await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal([...request.query.keys()].length, 0);
      assert.ok(!request.url.includes(KEYS.apiKey) && !request.url.includes(KEYS.apiSecret));
      assert.ok(!request.text.includes(KEYS.apiKey) && !request.text.includes(KEYS.apiSecret));
      assert.equal(formOf(request)['api_key'], undefined);
      assert.equal(formOf(request)['api_secret'], undefined);
      assert.ok(String(request.headers.authorization).startsWith('Basic '));
    }
  });

  test('[sms-t251] refused before the call: no sender, a template, a schedule, a validity out of range', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const cases: [string, Parameters<SmsVonage['send']>[0]][] = [
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['template', { from: 'Velo', to: '+12025550142', template: { id: 'rental' } }],
      [
        'send-at',
        { from: 'Velo', to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 3_600_000) },
      ],
      ['validity', { from: 'Velo', to: '+12025550142', text: 'Hi', validityMs: 19_999 }],
      ['validity', { from: 'Velo', to: '+12025550142', text: 'Hi', validityMs: 604_800_001 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t252] a refused number is a refused result; the others are sent', async () => {
    const sms = await connected();
    api.next.push(errorOf('33'));
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'vonage-status-33' },
    );
  });
});

describe('errors', () => {
  test('[sms-t253] every status of the answer, then the HTTP status', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['1', SmsQuotaError],
      ['2', SmsRejectedError],
      ['3', SmsRejectedError],
      ['4', SmsAuthenticationError],
      ['5', SmsProviderError],
      ['6', SmsInvalidNumberError],
      ['7', SmsRejectedError],
      ['8', SmsAuthenticationError],
      ['9', SmsQuotaError],
      ['10', SmsQuotaError],
      ['11', SmsAuthenticationError],
      ['12', SmsRejectedError],
      ['14', SmsAuthenticationError],
      ['15', SmsAuthenticationError],
      ['17', SmsRejectedError],
      ['22', SmsRejectedError],
      ['23', SmsRejectedError],
      ['29', SmsAuthenticationError],
      ['32', SmsAuthenticationError],
      ['33', SmsInvalidNumberError],
      ['99', SmsProviderError],
    ];
    for (const [status, cls] of cases) {
      api.next.push(errorOf(status));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${status}: ${String(e)}`);
    }
    const statuses: [number, SmsErrorClass][] = [
      [401, SmsAuthenticationError],
      [429, SmsQuotaError],
      [500, SmsProviderError],
      [503, SmsUnavailableError],
    ];
    for (const [status, cls] of statuses) {
      api.next.push({ status, body: {} });
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)}: ${String(e)}`);
    }
    api.next.push({ status: 200, body: { 'message-count': '1', messages: [{ status: '0' }] } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t254] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t255] missing credentials or a wrong message class stop the connect', async () => {
    attachFetch();
    const none = SmsVonage.named('none').configure({ apiKey: KEYS.apiKey, apiSecret: '' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.vonage.missing-credentials',
    );
    const wrong = SmsVonage.named('wrong')
      .configure({ ...KEYS, messageClass: 4 })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(wrong.connect()),
      'leyyo.sms.vonage.invalid-message-class',
    );
  });
});

describe('package', () => {
  test('[sms-t256] the config and the default address', () => {
    assert.equal(SMS_VONAGE_CONFIG, 'leyyo.sms.vonage.SmsVonageConfig');
    assert.equal(SMS_VONAGE_BASE_URL, 'https://rest.nexmo.com');
    assert.equal(typeof SmsVonageConfig, 'function');
  });
});
