import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { provider } from '@leyyo/core';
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
} from '@leyyo/sms';
import {
  SMS_SPIRIUS_BASE_URL,
  SMS_SPIRIUS_CONFIG,
  SMS_SPIRIUS_MAX_PARTS,
  SMS_SPIRIUS_MAX_RECIPIENTS,
  SmsSpirius,
  SmsSpiriusConfig,
  type SmsSpiriusOptions,
} from '@leyyo/sms-spirius';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, sentOf, transactionIdOf } from './spirius-api.ts';

/** The SMS the fake says the next messages take. */
let numberOfSms = 1;

const api = useFakeApi((request) => sentOf(request, api.delivered, numberOfSms));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  numberOfSms = 1;
});

/** A Spirius connection to the fake, open. */
async function connected(
  extra: Partial<SmsSpiriusOptions> = {},
  name = 'main',
): Promise<SmsSpirius> {
  attachFetch();
  const sms = SmsSpirius.named(name)
    .configure({ ...KEYS, baseUrl: `${api.url()}/v1`, from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t883] one request to every recipient with Basic; a transaction id per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected({ notifyUrl: 'https://velo.example/sms', isDryRun: true });
    // No call at connect.
    assert.equal(api.requests().length, before);
    numberOfSms = 2;
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
      sendAt: new Date('2099-01-02T03:04:05.250Z'),
      validityMs: 90_500,
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v1/sms/mt/send');
    const basic = Buffer.from(`${KEYS.username}:${KEYS.password}`).toString('base64');
    assert.equal(request.headers.authorization, `Basic ${basic}`);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(bodyOf(request), {
      message: 'Your bike waits at the branch.',
      to: ['+12025550142', '+447700900123'],
      from: 'Velo',
      fromType: 'alphanumeric',
      // UTC, the seconds rounded up.
      sendAt: '2099-01-02 03:04:06',
      sendAtTimeZone: 'UTC',
      // Minutes, rounded up.
      validityPeriod: 2,
      externalMessageId: 'R-1001',
      deliveryReport: true,
      dlrCallbackUrl: 'https://velo.example/sms',
      dryRun: true,
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    testMatch.same(sent.refused, []);
    testMatch.same(
      sent.results.map((r) => [r.messageId, r.segments]),
      [
        [transactionIdOf(api.delivered, 0), 2],
        [transactionIdOf(api.delivered, 1), 2],
      ],
    );
  });

  test('[sms-t884] one recipient as a string; a number as international, a short code as short; only the given fields', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: '+12025550100' });
    const sent = await sms.send({ to: '+12025550142', text: 'Hi' });
    await sms.send({ from: '12345', to: '+12025550142', text: 'Hi' });
    const [phone, short] = api.requests().slice(before);
    testMatch.same(bodyOf(phone), {
      message: 'Hi',
      to: '+12025550142',
      from: '+12025550100',
      fromType: 'international',
    });
    testMatch.same(bodyOf(short), {
      message: 'Hi',
      to: '+12025550142',
      from: '12345',
      fromType: 'short',
    });
    assert.match(sent.messageId, /^28fc2e4a-/);
    // No sender: the account's default.
    const none = await connected({ from: undefined }, 'none');
    const at = api.requests().length;
    await none.send({ to: '+12025550142', text: 'Hi' });
    const body = bodyOf(api.requests()[at]);
    assert.equal(body['from'], undefined);
    assert.equal(body['fromType'], undefined);
  });

  test('[sms-t885] a single id for several recipients is the batch id; a 202 without an id fails as the provider', async () => {
    const sms = await connected();
    api.next.push({ status: 202, body: { detail: 'Accepted for delivery', transactionId: 'one' } });
    const one = await sms.send({ to: ['+12025550142', '+12025550143'], text: 'Hi' });
    assert.equal(one.accepted.length, 2);
    assert.ok(one.results.every((r) => r.messageId === undefined));
    assert.equal(one.messageId, 'one');
    // A 202 without an id cannot be followed: the base fails it as the provider's.
    api.next.push({ status: 202, body: { detail: 'Accepted for delivery' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t886] refused before the call: a template, too many numbers or parts, a validity out of range, a long reference', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_SPIRIUS_MAX_RECIPIENTS + 1 },
      (_, i) => `+${String(12025550100 + i)}`,
    );
    const cases: [string, Parameters<SmsSpirius['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['to', { to: many, text: 'Hi' }],
      ['text', { to: '+12025550142', text: 'a'.repeat(153 * SMS_SPIRIUS_MAX_PARTS + 1) }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 59_999 }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 20_160 * 60_000 + 1 }],
      ['reference', { to: '+12025550142', text: 'Hi', reference: 'R'.repeat(65) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    // The longest text and the most recipients go.
    const most = await sms.send({
      to: many.slice(0, SMS_SPIRIUS_MAX_RECIPIENTS),
      text: 'a'.repeat(153 * SMS_SPIRIUS_MAX_PARTS),
    });
    assert.equal(most.accepted.length, SMS_SPIRIUS_MAX_RECIPIENTS);
  });
});

describe('errors', () => {
  test('[sms-t887] an error by its status, 402 (account disabled) as authentication; the detail its reason', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [errorOf(400, "Missing mandatory parameter: 'to'"), SmsRejectedError],
      [errorOf(401, 'Not authenticated'), SmsAuthenticationError],
      [errorOf(402, 'Account is disabled'), SmsAuthenticationError],
      [errorOf(403, 'Source IP not whitelisted'), SmsAuthenticationError],
      [errorOf(429, 'Rate limit exceeded'), SmsQuotaError],
      [errorOf(500, 'Internal error'), SmsProviderError],
      [errorOf(503), SmsUnavailableError],
      [errorOf(504), SmsTimeoutError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
    }
    api.next.push(errorOf(402, 'Account is disabled'));
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsAuthenticationError);
    assert.equal(e.params['reason'], 'Account is disabled');
  });

  test('[sms-t888] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9/v1' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t889] no username or no password stops the connect', async () => {
    attachFetch();
    const none = SmsSpirius.named('none').configure({ baseUrl: api.url() }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.spirius.missing-credentials',
    );
    const noPassword = SmsSpirius.named('no-password')
      .configure({ username: KEYS.username, baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noPassword.connect()),
      'leyyo.sms.spirius.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t890] the config, the address and the limits', () => {
    assert.equal(SMS_SPIRIUS_CONFIG, 'leyyo.sms.spirius.SmsSpiriusConfig');
    assert.equal(SMS_SPIRIUS_BASE_URL, 'https://rest.spirius.com/v1');
    assert.equal(SMS_SPIRIUS_MAX_RECIPIENTS, 50);
    assert.equal(SMS_SPIRIUS_MAX_PARTS, 10);
    assert.equal(typeof SmsSpiriusConfig, 'function');
  });
});
