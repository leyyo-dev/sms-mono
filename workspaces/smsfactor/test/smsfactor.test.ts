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
  SMS_SMSFACTOR_BASE_URL,
  SMS_SMSFACTOR_CONFIG,
  SmsSmsfactor,
  SmsSmsfactorConfig,
  type SmsSmsfactorOptions,
} from '@leyyo/sms-smsfactor';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, creditsOf, errorOf, KEYS, sentOf } from './smsfactor-api.ts';

const api = useFakeApi((request) =>
  request.method === 'GET' ? creditsOf() : sentOf(api.delivered),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An SMSFactor connection to the fake, open. */
async function connected(
  extra: Partial<SmsSmsfactorOptions> = {},
  name = 'main',
): Promise<SmsSmsfactor> {
  attachFetch();
  const sms = SmsSmsfactor.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

/** The `sms.message` of the one request a send made. */
async function sentMessage(
  sms: SmsSmsfactor,
  message: Parameters<SmsSmsfactor['send']>[0],
): Promise<Record<string, unknown>> {
  const before = api.requests().length;
  await sms.send(message);
  const requests = api.requests().slice(before);
  assert.equal(requests.length, 1);
  return (bodyOf(requests[0])['sms'] as { message: Record<string, unknown> }).message;
}

describe('the request', () => {
  test('[sms-t680] one campaign per recipient, the token as Bearer, JSON asked for, the ticket as messageId', async () => {
    const before = api.requests().length;
    const sms = await connected({ pushType: 'alert' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.path, '/send');
      assert.equal(request.headers.authorization, 'Bearer velo-token');
      assert.equal(request.headers.accept, 'application/json');
      assert.equal(request.headers['correlation-id'], undefined);
    }
    testMatch.same(
      requests
        .map((r) => bodyOf(r))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      ['12025550142', '447700900123'].map((value) => ({
        sms: {
          message: { text: 'Your bike waits at the branch.', pushtype: 'alert', sender: 'Velo' },
          recipients: { gsm: [{ gsmsmsid: 'R-1001', value }] },
        },
      })),
    );
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => /^\d+$/.test(r.messageId ?? '')));
    assert.notEqual(sent.results[0]?.messageId, sent.results[1]?.messageId);
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[sms-t681] sendAt on the wall clock of Paris, unicode for a text outside GSM-7, no sender for the account number', async () => {
    const sms = await connected({ from: undefined });
    const summer = await sentMessage(sms, {
      to: '+12025550142',
      text: 'Hi',
      sendAt: new Date('2027-07-01T08:00:05.400Z'),
    });
    testMatch.same(summer, { text: 'Hi', delay: '2027-07-01 10:00:05' });
    assert.equal(summer['sender'], undefined);
    const winter = await sentMessage(sms, {
      to: '+12025550142',
      text: 'Bisikletiniz şubede sizi bekliyor.',
      sendAt: new Date('2027-01-15T08:00:00Z'),
    });
    testMatch.same(winter, {
      text: 'Bisikletiniz şubede sizi bekliyor.',
      delay: '2027-01-15 09:00:00',
      unicode: 1,
    });
  });

  test('[sms-t682] refused before the call: a number or a short code as sender, a template, a validity', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsSmsfactor['send']>[0]][] = [
      ['from', { from: '+12025550100', to: '+12025550142', text: 'Hi' }],
      ['from', { from: '12345', to: '+12025550142', text: 'Hi' }],
      ['template', { to: '+12025550142', template: { id: 'T1' } }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 60_000 }],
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
  test('[sms-t683] the status codes of a 200 answer; -8 (moderation) is taken', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [-1, SmsAuthenticationError],
      [-2, SmsRejectedError],
      [-3, SmsQuotaError],
      [-4, SmsRejectedError],
      [-5, SmsRejectedError],
      [-6, SmsRejectedError],
      [-7, SmsRejectedError],
      [-99, SmsProviderError],
      [-42, SmsProviderError],
    ];
    for (const [code, cls] of cases) {
      api.next.push(errorOf(code));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
      if (code !== -42) {
        assert.equal(e.params['reason'], String(code));
      }
    }
    api.next.push(sentOf(7, { status: '-8', message: 'Moderation' }));
    const moderated = await sms.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(moderated.messageId, '14672475');
    api.next.push({ status: 200, headers: { 'content-type': 'text/xml' }, body: '<response/>' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t684] a number filtered out fails by its counter; with others it is a refused result', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['invalid', SmsInvalidNumberError],
      ['npai', SmsInvalidNumberError],
      ['blacklisted', SmsRejectedError],
      ['duplicated', SmsRejectedError],
      ['not_allowed', SmsAuthenticationError],
      ['flood', SmsQuotaError],
      ['country_limit', SmsQuotaError],
    ];
    for (const [counter, cls] of cases) {
      api.next.push(sentOf(0, { sent: 0, [counter]: 1 }));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${counter}: ${String(e)}`);
      assert.equal(e.params['reason'], counter);
    }
    api.next.push(sentOf(0, { sent: 0 }));
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsRejectedError);
    // Two recipients, two calls: the first is filtered out, the second taken.
    api.next.push(sentOf(0, { sent: 0, blacklisted: 1 }));
    const sent = await sms.send({ to: ['+12025550142', '+12025550143'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    assert.ok(sent.results.some((r) => !r.isAccepted && r.reason === 'blacklisted'));
  });

  test('[sms-t685] an HTTP error by the status code of its body first, then by its status', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [errorOf(-1, 401), SmsAuthenticationError],
      [errorOf(-3, 400), SmsQuotaError],
      [{ status: 401, body: 'Unauthorized' }, SmsAuthenticationError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 413, body: 'Too Large' }, SmsRejectedError],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(reply.status)}: ${String(e)}`);
    }
  });

  test('[sms-t686] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t687] no token stops the connect', async () => {
    attachFetch();
    const none = SmsSmsfactor.named('none').configure({ token: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.smsfactor.missing-token',
    );
  });

  test('[sms-t688] ping reads the credits; a refused token fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/credits');
    assert.equal(request.headers.authorization, 'Bearer velo-token');
    api.next.push(errorOf(-1));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t689] the config and the address', () => {
    assert.equal(SMS_SMSFACTOR_CONFIG, 'leyyo.sms.smsfactor.SmsSmsfactorConfig');
    assert.equal(SMS_SMSFACTOR_BASE_URL, 'https://api.smsfactor.com');
    assert.equal(typeof SmsSmsfactorConfig, 'function');
  });
});
