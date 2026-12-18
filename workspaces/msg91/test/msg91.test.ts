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
  SMS_MSG91_BASE_URL,
  SMS_MSG91_CONFIG,
  SmsMsg91,
  SmsMsg91Config,
  type SmsMsg91Options,
} from '@leyyo/sms-msg91';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf, TEMPLATE } from './msg91-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An MSG91 connection to the fake, open. */
async function connected(extra: Partial<SmsMsg91Options> = {}): Promise<SmsMsg91> {
  attachFetch();
  const sms = SmsMsg91.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'VELOIN',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t746] one request to every recipient with the template, the auth key and the schedule in IST', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    // Midnight UTC a day or two ahead: 05:30 on the same day in India.
    const ahead = new Date(Date.now() + 2 * 86_400_000);
    const sendAt = new Date(
      Date.UTC(ahead.getUTCFullYear(), ahead.getUTCMonth(), ahead.getUTCDate()),
    );
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      template: TEMPLATE,
      sendAt,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/api/v5/flow');
    assert.equal(request.headers['authkey'], KEYS.authKey);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(request.body, {
      template_id: TEMPLATE.id,
      sender: 'VELOIN',
      schtime: `${sendAt.toISOString().slice(0, 10)} 05:30:00`,
      CRQID: 'R-1001',
      realTimeResponse: '1',
      recipients: [
        { branch: 'Kadıköy', mobiles: '12025550142' },
        { branch: 'Kadıköy', mobiles: '447700900123' },
      ],
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.messageId.startsWith('3366'));
    assert.ok(sent.results.every((r) => r.isAccepted && r.messageId === undefined));
  });

  test('[sms-t747] only the given fields; a reference that is no CRQID is dropped', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: undefined });
    await sms.send({
      to: '+12025550142',
      template: { id: 'velo-plain' },
      reference: 'order #1001',
    });
    const [request] = api.requests().slice(before);
    assert.equal(request?.path, '/api/v5/flow');
    testMatch.same(request.body, {
      template_id: 'velo-plain',
      realTimeResponse: '1',
      recipients: [{ mobiles: '12025550142' }],
    });
  });

  test('[sms-t748] refused before the call: a text, a validity, a schedule over three weeks, a variable named mobiles', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsMsg91['send']>[0]][] = [
      ['text', { to: '+12025550142', text: 'Your bike waits at the branch.' }],
      ['validity', { to: '+12025550142', template: TEMPLATE, validityMs: 60_000 }],
      [
        'send-at',
        { to: '+12025550142', template: TEMPLATE, sendAt: new Date(Date.now() + 22 * 86_400_000) },
      ],
      ['template', { to: '+12025550142', template: { id: 'x', data: { mobiles: '1' } } }],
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
  test('[sms-t749] the codes of MSG91 first, in a 200 or another status', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['101', SmsInvalidNumberError],
      ['202', SmsInvalidNumberError],
      ['604', SmsInvalidNumberError],
      ['201', SmsAuthenticationError],
      ['203', SmsAuthenticationError],
      ['207', SmsAuthenticationError],
      ['418', SmsAuthenticationError],
      ['603', SmsAuthenticationError],
      ['301', SmsQuotaError],
      ['302', SmsQuotaError],
      ['211', SmsRejectedError],
      ['311', SmsRejectedError],
      ['400', SmsRejectedError],
      ['402', SmsRejectedError],
      ['306', SmsUnavailableError],
      ['601', SmsProviderError],
      ['999', SmsRejectedError],
    ];
    for (const [code, cls] of cases) {
      for (const status of [200, 400]) {
        api.next.push(errorOf(status, code));
        const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', template: TEMPLATE }));
        assert.ok(e instanceof cls, `${code} (${String(status)}): ${String(e)}`);
        assert.equal(e.params['reason'], code);
      }
    }
  });

  test('[sms-t750] without a code, the status; a 200 error without a code is rejected', async () => {
    const sms = await connected();
    const cases: [FakeAnswer, SmsErrorClass][] = [
      [errorOf(200), SmsRejectedError],
      [errorOf(400), SmsRejectedError],
      [
        {
          status: 401,
          body: { status: 'fail', hasError: true, errors: 'Unauthorized', apiError: null },
        },
        SmsAuthenticationError,
      ],
      [errorOf(429), SmsQuotaError],
      [errorOf(500), SmsProviderError],
      [errorOf(503), SmsUnavailableError],
      [{ status: 200, body: { type: 'success' } }, SmsProviderError],
      [{ status: 200, body: { message: 'x' } }, SmsProviderError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', template: TEMPLATE }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
    }
  });

  test('[sms-t751] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', template: TEMPLATE }), SmsUnavailableError);
  });

  test('[sms-t752] no auth key stops the connect', async () => {
    attachFetch();
    const noKey = SmsMsg91.named('no-key').configure({ authKey: ' ', baseUrl: api.url() }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(noKey.connect()),
      'leyyo.sms.msg91.missing-auth-key',
    );
  });
});

describe('package', () => {
  test('[sms-t753] the config and the default address', () => {
    assert.equal(SMS_MSG91_CONFIG, 'leyyo.sms.msg91.SmsMsg91Config');
    assert.equal(SMS_MSG91_BASE_URL, 'https://control.msg91.com');
    assert.equal(typeof SmsMsg91Config, 'function');
  });
});
