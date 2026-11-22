import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsAuthenticationError,
  SmsInvalidError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsTimeoutError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
  type SmsMessage,
} from '@leyyo/sms';
import {
  SMS_HUAWEI_BEIJING_BASE_URL,
  SMS_HUAWEI_CONFIG,
  SMS_HUAWEI_MAX_RECIPIENTS,
  SMS_HUAWEI_SINGAPORE_BASE_URL,
  SmsHuawei,
  SmsHuaweiConfig,
  type SmsHuaweiOptions,
} from '@leyyo/sms-huawei';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { CHANNEL, errorOf, isSigned, KEYS, paramsOf, sentOf, statusOf } from './huawei-api.ts';

const api = useFakeApi((request) => sentOf(request, api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** A Huawei connection to the fake, open. */
async function connected(extra: Partial<SmsHuaweiOptions> = {}, name = 'main'): Promise<SmsHuawei> {
  attachFetch();
  const sms = SmsHuawei.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), channel: CHANNEL, ...extra })
    .attach();
  await sms.connect();
  return sms;
}

/** A template message to two recipients. */
const TEMPLATED: SmsMessage = {
  to: ['+12025550142', '+447700900123'],
  template: { id: 'b3fa4c8e5d7a41f6a8b2c9d0e1f2a3b4', data: { '2': '15', '1': '4821' } },
  reference: 'R-1001',
  tags: ['rental'],
};

describe('the request', () => {
  test('[sms-t129] one batchSendSms with X-WSSE to every number; a result and an id per number', async () => {
    const before = api.requests().length;
    const sms = await connected({
      signature: 'Velo',
      statusCallback: 'https://velo.example.com/sms/status',
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send(TEMPLATED);
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/sms/batchSendSms/v1');
    assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
    assert.equal(request.headers['correlation-id'], undefined);
    assert.ok(isSigned(request), String(request.headers['x-wsse']));
    testMatch.same(paramsOf(request), {
      from: CHANNEL,
      to: '+12025550142,+447700900123',
      templateId: 'b3fa4c8e5d7a41f6a8b2c9d0e1f2a3b4',
      // ${1} and ${2}, in their order.
      templateParas: '["4821","15"]',
      statusCallback: 'https://velo.example.com/sms/status',
      signature: 'Velo',
      extend: 'R-1001',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.messageId?.startsWith('huawei-')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t130] a template without data has no params; no options, no extend', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const sent = await sms.send({ to: '+12025550142', template: { id: 't1' } });
    assert.equal(sent.accepted.length, 1);
    const [request] = api.requests().slice(before);
    assert.ok(request !== undefined);
    testMatch.same(paramsOf(request), { from: CHANNEL, to: '+12025550142', templateId: 't1' });
  });

  test('[sms-t131] refused before the call', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_HUAWEI_MAX_RECIPIENTS + 1 },
      (_v, index) => `+1202555${String(index).padStart(4, '0')}`,
    );
    const template = { id: 't1', data: { '1': '4821' } };
    const cases: [string, SmsMessage][] = [
      ['text', { to: '+12025550142', text: 'Hi' }],
      ['to', { to: many, template }],
      ['send-at', { to: '+12025550142', template, sendAt: new Date(Date.now() + 3_600_000) }],
      ['validity', { to: '+12025550142', template, validityMs: 60_000 }],
      ['reference', { to: '+12025550142', template, reference: 'R 1001' }],
      ['reference', { to: '+12025550142', template, reference: '{R}' }],
      ['reference', { to: '+12025550142', template, reference: 'x'.repeat(129) }],
      ['template', { to: '+12025550142', template: { id: '1', data: { code: '4821' } } }],
      ['template', { to: '+12025550142', template: { id: '1', data: { '1': 'a', '3': 'b' } } }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    // The sender is the connection's channel; a message gives none.
    const e = await testTool.rejectionOf(sms.send({ from: 'Velo', to: '+12025550142', template }));
    assert.ok(e instanceof SmsInvalidError);
    assert.equal(e.params['field'], 'from');
    assert.equal(api.requests().length, before);
  });

  test('[sms-t132] a number Huawei refuses is a refused result with its status; the others are sent', async () => {
    const sms = await connected();
    api.next.push(statusOf('+447700900123', 'E200028'));
    // The answer has only the refused number; the other one has no status.
    await assert.rejects(sms.send(TEMPLATED), SmsProviderError);
    api.next.push({
      body: {
        code: '000000',
        result: [
          { originTo: '+12025550142', smsMsgId: 'huawei-1', status: '000000' },
          { originTo: '+447700900123', smsMsgId: '', status: 'E200041' },
        ],
      },
    });
    const sent = await sms.send(TEMPLATED);
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+447700900123']);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'E200041' },
    );
  });
});

describe('errors', () => {
  test('[sms-t133] the code of an error status, then the status', async () => {
    const sms = await connected();
    const cases: [number, string, SmsErrorClass][] = [
      [400, 'E000001', SmsAuthenticationError],
      [400, 'E000025', SmsAuthenticationError],
      [401, 'E000101', SmsAuthenticationError],
      [401, 'E000105', SmsAuthenticationError],
      [401, 'E000110', SmsAuthenticationError],
      [403, 'E000620', SmsAuthenticationError],
      [403, 'E000623', SmsQuotaError],
      [403, 'E000630', SmsQuotaError],
      [400, 'E000503', SmsRejectedError],
      [500, 'E999999', SmsProviderError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(sms.send(TEMPLATED));
      assert.ok(e instanceof cls, `${code}: ${String(e)}`);
    }
  });

  test('[sms-t134] every number refused, also as E000510: the class of the first status', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['E200015', SmsQuotaError],
      ['E200048', SmsQuotaError],
      ['E200030', SmsRejectedError],
      ['E200099', SmsRejectedError],
    ];
    for (const [status, cls] of cases) {
      api.next.push(statusOf('+12025550142', status));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', template: { id: 't' } }));
      assert.ok(e instanceof cls, `${status}: ${String(e)}`);
      assert.equal(e.params['reason'], status);
    }
    api.next.push({
      status: 400,
      body: {
        code: 'E000510',
        description: 'send failed',
        result: [{ originTo: '+12025550142', status: 'E200048' }],
      },
    });
    await assert.rejects(sms.send({ to: '+12025550142', template: { id: 't' } }), SmsQuotaError);
  });

  test('[sms-t135] a code of 200 without statuses, statuses, a server not reached, a send past its limit', async () => {
    const sms = await connected({ callTimeoutMs: 300 });
    api.next.push({ body: { code: 'E000623', description: 'limit' } });
    await assert.rejects(sms.send(TEMPLATED), SmsQuotaError);
    api.next.push({ status: 503, body: 'Service Unavailable' });
    await assert.rejects(sms.send(TEMPLATED), SmsUnavailableError);
    api.next.push('hang');
    await assert.rejects(sms.send(TEMPLATED), SmsTimeoutError);
    api.next.push({ body: { code: '000000' } });
    await assert.rejects(sms.send(TEMPLATED), SmsProviderError);
    const closed = await connected({ baseUrl: 'http://127.0.0.1:9' }, 'closed');
    await assert.rejects(closed.send(TEMPLATED), SmsUnavailableError);
  });
});

describe('package', () => {
  test('[sms-t136] the config and the addresses', () => {
    assert.equal(SMS_HUAWEI_CONFIG, 'leyyo.sms.huawei.SmsHuaweiConfig');
    assert.equal(
      SMS_HUAWEI_SINGAPORE_BASE_URL,
      'https://smsapi.ap-southeast-1.myhuaweicloud.com:443',
    );
    assert.equal(SMS_HUAWEI_BEIJING_BASE_URL, 'https://smsapi.cn-north-4.myhuaweicloud.com:443');
    assert.equal(SMS_HUAWEI_MAX_RECIPIENTS, 500);
    assert.equal(typeof SmsHuaweiConfig, 'function');
  });

  test('[sms-t137] the config reads SMS_HUAWEI_*', () => {
    vi.stubEnv('SMS_HUAWEI_APP_KEY', KEYS.appKey);
    vi.stubEnv('SMS_HUAWEI_APP_SECRET', KEYS.appSecret);
    vi.stubEnv('SMS_HUAWEI_BASE_URL', SMS_HUAWEI_SINGAPORE_BASE_URL);
    vi.stubEnv('SMS_HUAWEI_CHANNEL', CHANNEL);
    vi.stubEnv('SMS_HUAWEI_SIGNATURE', 'Velo');
    const sms = SmsHuawei.configure(SMS_HUAWEI_CONFIG).attach();
    config.load({ sources: [envSource()] });
    const options = sms.$leyyo.options();
    assert.equal(options.appSecret, KEYS.appSecret);
    testMatch.like(options, {
      appKey: KEYS.appKey,
      baseUrl: SMS_HUAWEI_SINGAPORE_BASE_URL,
      channel: CHANNEL,
      signature: 'Velo',
    });
  });
});
