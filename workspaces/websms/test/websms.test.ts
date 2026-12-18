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
  SMS_WEBSMS_BASE_URL,
  SMS_WEBSMS_CONFIG,
  SMS_WEBSMS_MAX_RECIPIENTS,
  SMS_WEBSMS_REPORT_ANSWER,
  SmsWebsms,
  SmsWebsmsConfig,
  type SmsWebsmsOptions,
} from '@leyyo/sms-websms';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, sentOf, USER } from './websms-api.ts';

/** The SMS the fake says it made for the next sends. */
let smsCount = 1;

const api = useFakeApi((request) => sentOf(request, api.delivered, smsCount));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  smsCount = 1;
});

/** A websms connection to the fake, open. */
async function connected(extra: Partial<SmsWebsmsOptions> = {}, name = 'main'): Promise<SmsWebsms> {
  attachFetch();
  const sms = SmsWebsms.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t758] one request to every recipient, the access token as Bearer; the transfer id', async () => {
    const before = api.requests().length;
    const sms = await connected({
      contentCategory: 'informational',
      notifyUrl: 'https://velo.example/sms',
      isTest: true,
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
      validityMs: 90_500,
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/rest/smsmessaging/text');
    assert.equal(request.headers.authorization, `Bearer ${KEYS.accessToken}`);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(bodyOf(request), {
      recipientAddressList: ['12025550142', '447700900123'],
      messageContent: 'Your bike waits at the branch.',
      senderAddress: 'Velo',
      senderAddressType: 'alphanumeric',
      clientMessageId: 'R-1001',
      // Seconds, rounded up.
      validityPeriode: 91,
      contentCategory: 'informational',
      notificationCallbackUrl: 'https://velo.example/sms',
      test: true,
    });
    assert.match(sent.messageId, /^00\d{18}$/);
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    testMatch.same(sent.refused, []);
  });

  test('[sms-t759] Basic of a user; a number as international, a short code as shortcode; only the given fields', async () => {
    const before = api.requests().length;
    const sms = await connected({ ...USER, accessToken: undefined, from: '+12025550100' });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    await sms.send({ from: '12345', to: '+12025550142', text: 'Hi' });
    const [phone, short] = api.requests().slice(before);
    const basic = Buffer.from(`${USER.username}:${USER.password}`).toString('base64');
    assert.equal(phone?.headers.authorization, `Basic ${basic}`);
    testMatch.same(bodyOf(phone), {
      recipientAddressList: ['12025550142'],
      messageContent: 'Hi',
      senderAddress: '12025550100',
      senderAddressType: 'international',
    });
    testMatch.same(bodyOf(short), {
      recipientAddressList: ['12025550142'],
      messageContent: 'Hi',
      senderAddress: '12345',
      senderAddressType: 'shortcode',
    });
    // No sender: the account's default.
    const none = await connected({ from: undefined }, 'none');
    const at = api.requests().length;
    await none.send({ to: '+12025550142', text: 'Hi' });
    const body = bodyOf(api.requests()[at]);
    assert.equal(body['senderAddress'], undefined);
    assert.equal(body['senderAddressType'], undefined);
  });

  test('[sms-t760] smsCount is the parts of a lone recipient; 2001 (queued) is taken too', async () => {
    const sms = await connected();
    smsCount = 3;
    const one = await sms.send({ to: '+12025550142', text: 'Your bike waits. '.repeat(20) });
    assert.equal(one.results[0]?.segments, 3);
    // Two recipients: the count of the request is not split; the base counts the parts.
    smsCount = 2;
    const two = await sms.send({ to: ['+12025550142', '+12025550143'], text: 'Hi' });
    assert.ok(two.results.every((r) => r.segments === 1));
    api.next.push({
      status: 200,
      body: { statusCode: 2001, statusMessage: 'OK_QUEUED', transferId: 'queued-1', smsCount: 1 },
    });
    const queued = await sms.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(queued.messageId, 'queued-1');
    assert.equal(queued.accepted.length, 1);
  });

  test('[sms-t761] refused before the call: a template, a send time, too many numbers, a validity out of range', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_WEBSMS_MAX_RECIPIENTS + 1 },
      (_, i) => `+${String(12025550000 + i)}`,
    );
    const cases: [string, Parameters<SmsWebsms['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['send-at', { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 3_600_000) }],
      ['to', { to: many, text: 'Hi' }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 59_999 }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 3 * 86_400_000 + 1 }],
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
  test('[sms-t762] the statusCode inside a 200 first: the request is refused whole, the code its reason', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [4001, SmsAuthenticationError],
      [4003, SmsAuthenticationError],
      [4014, SmsAuthenticationError],
      [4021, SmsAuthenticationError],
      [4022, SmsAuthenticationError],
      [4035, SmsAuthenticationError],
      [4002, SmsInvalidNumberError],
      [4009, SmsRejectedError],
      [4019, SmsRejectedError],
      [4026, SmsRejectedError],
      [4029, SmsRejectedError],
      [4031, SmsRejectedError],
      [4042, SmsRejectedError],
      [4043, SmsRejectedError],
      [4099, SmsRejectedError],
      [4013, SmsQuotaError],
      [4023, SmsQuotaError],
      [4025, SmsQuotaError],
      [5000, SmsProviderError],
      [5003, SmsUnavailableError],
      [5999, SmsProviderError],
    ];
    for (const [code, cls] of cases) {
      api.next.push(errorOf(code));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
      assert.equal(e.params['reason'], String(code));
    }
  });

  test('[sms-t763] an HTTP error by its statusCode, else its status; an answer without a statusCode is the provider', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [{ status: 401 }, SmsAuthenticationError],
      [{ status: 403 }, SmsAuthenticationError],
      [{ status: 429 }, SmsQuotaError],
      [{ status: 400 }, SmsRejectedError],
      [{ status: 500 }, SmsProviderError],
      [{ status: 503 }, SmsUnavailableError],
      [errorOf(4002, 400), SmsInvalidNumberError],
      [errorOf(4013, 400), SmsQuotaError],
      [{ status: 400, body: { statusCode: '4001', statusMessage: 'x' } }, SmsAuthenticationError],
      [{ status: 200, body: { transferId: 'x' } }, SmsProviderError],
      [{ status: 200, body: { statusCode: null } }, SmsProviderError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
    }
  });

  test('[sms-t764] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t765] no credentials, a user without a password, or a token and a user stop the connect', async () => {
    attachFetch();
    const none = SmsWebsms.named('none').configure({ baseUrl: api.url() }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.websms.missing-credentials',
    );
    const noPassword = SmsWebsms.named('no-password')
      .configure({ username: USER.username, baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noPassword.connect()),
      'leyyo.sms.websms.missing-credentials',
    );
    const both = SmsWebsms.named('both')
      .configure({ ...KEYS, ...USER, baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(both.connect()),
      'leyyo.sms.websms.two-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t766] the config, the address, the recipient limit and the answer to a report', () => {
    assert.equal(SMS_WEBSMS_CONFIG, 'leyyo.sms.websms.SmsWebsmsConfig');
    assert.equal(SMS_WEBSMS_BASE_URL, 'https://api.websms.com');
    assert.equal(SMS_WEBSMS_MAX_RECIPIENTS, 1000);
    testMatch.same(SMS_WEBSMS_REPORT_ANSWER, { statusCode: 2000, statusMessage: 'ok' });
    assert.equal(typeof SmsWebsmsConfig, 'function');
  });
});
