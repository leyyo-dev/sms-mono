import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { BaseError, provider } from '@leyyo/core';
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
  SMS_INFOBIP_CONFIG,
  SmsInfobip,
  SmsInfobipConfig,
  type SmsInfobipOptions,
} from '@leyyo/sms-infobip';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, KEYS, rejected, sentOf, serviceErrorOf, type FakeStatus } from './infobip-api.ts';

/** The statuses the fake answers for the destinations of the next send. */
let statuses: FakeStatus[] = [];

const api = useFakeApi((request) => sentOf(request, api.delivered, statuses, 2));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  statuses = [];
});

/** An Infobip connection to the fake, open. */
async function connected(extra: Partial<SmsInfobipOptions> = {}): Promise<SmsInfobip> {
  attachFetch();
  const sms = SmsInfobip.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t148] one message to every recipient, Basic of the user; the bulk id, ids and parts', async () => {
    const before = api.requests().length;
    const sms = await connected({
      notifyUrl: 'https://velo.example/sms',
      entityId: 'velo-entity',
      applicationId: 'velo-app',
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    // A send time within 180 days.
    const soon = new Date(Date.now() + 60 * 60 * 1000);
    const sent = await sms.send({
      to: ['+12025550142', '+15145550142'],
      text: 'Your bike waits at the branch.',
      sendAt: soon,
      validityMs: 90_500,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/sms/3/messages');
    const basic = Buffer.from(`${KEYS.username}:${KEYS.password}`).toString('base64');
    assert.equal(request.headers.authorization, `Basic ${basic}`);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(request.body, {
      messages: [
        {
          sender: '12025550100',
          destinations: [{ to: '12025550142' }, { to: '15145550142' }],
          content: { text: 'Your bike waits at the branch.' },
          options: {
            // Seconds, rounded up.
            validityPeriod: { amount: 91, timeUnit: 'SECONDS' },
            platform: { entityId: 'velo-entity', applicationId: 'velo-app' },
          },
          webhooks: { delivery: { url: 'https://velo.example/sms' }, callbackData: 'R-1001' },
        },
      ],
      options: {
        schedule: { sendAt: soon.toISOString().replace('Z', '+0000') },
        includeSmsCountInResponse: true,
      },
    });
    testMatch.same(sent.accepted, ['+12025550142', '+15145550142']);
    assert.ok(sent.messageId.startsWith('bulk-'));
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('msg-')));
  });

  test('[sms-t149] an alphanumeric sender as it is; only the given fields', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: 'Velo' });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const [request] = api.requests().slice(before);
    assert.equal(request?.path, '/sms/3/messages');
    testMatch.same(request.body, {
      messages: [
        { sender: 'Velo', destinations: [{ to: '12025550142' }], content: { text: 'Hi' } },
      ],
      options: { includeSmsCountInResponse: true },
    });
  });

  test('[sms-t150] a rejected destination is a refused result with its status name', async () => {
    const sms = await connected();
    statuses = [rejected('REJECTED_DND')];
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    testMatch.same(sent.accepted, ['+15145550142']);
    testMatch.same(sent.refused, ['+12025550142']);
    assert.equal(sent.results[0]?.reason, 'REJECTED_DND');
  });

  test('[sms-t151] every destination rejected: the class of the first status', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['REJECTED_NETWORK', SmsInvalidNumberError],
      ['REJECTED_PREFIX_MISSING', SmsInvalidNumberError],
      ['REJECTED_DESTINATION', SmsInvalidNumberError],
      ['REJECTED_DND', SmsRejectedError],
      ['REJECTED_DESTINATION_BLOCKLISTED', SmsRejectedError],
      ['SIGNALS_BLOCKED', SmsRejectedError],
      ['REJECTED_MESSAGE_TOO_LONG', SmsRejectedError],
      ['REJECTED_SOURCE', SmsAuthenticationError],
      ['REJECTED_SENDER', SmsAuthenticationError],
      ['REJECTED_ROUTE_NOT_AVAILABLE', SmsAuthenticationError],
      ['REJECTED_DESTINATION_NOT_REGISTERED', SmsAuthenticationError],
      ['REJECTED_NOT_ENOUGH_CREDITS', SmsQuotaError],
      ['REJECTED_PREPAID_PACKAGE_EXPIRED', SmsQuotaError],
      ['REJECTED_FLOODING_FILTER', SmsQuotaError],
      ['REJECTED_SYSTEM_ERROR', SmsProviderError],
      ['REJECTED_VELO_UNKNOWN', SmsRejectedError],
    ];
    for (const [name, cls] of cases) {
      statuses = [rejected(name)];
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${name}: ${String(e)}`);
      assert.equal(e.params['reason'], name);
    }
  });

  test('[sms-t152] refused before the call: a template, a long text, validity or schedule', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsInfobip['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      // 26 parts of 153 GSM-7 characters.
      ['text', { to: '+12025550142', text: 'a'.repeat(153 * 25 + 1) }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 48 * 3_600_000 + 1 }],
      [
        'send-at',
        { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 181 * 86_400_000) },
      ],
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
  test('[sms-t153] the codes of Infobip first, then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(400), SmsRejectedError],
      [errorOf(401), SmsAuthenticationError],
      [errorOf(403), SmsAuthenticationError],
      [errorOf(429), SmsQuotaError],
      [errorOf(500), SmsProviderError],
      [errorOf(502), SmsUnavailableError],
      [errorOf(503), SmsUnavailableError],
      [serviceErrorOf(401, 'UNAUTHORIZED'), SmsAuthenticationError],
      [serviceErrorOf(400, 'TOO_MANY_REQUESTS'), SmsQuotaError],
      [serviceErrorOf(400, 'BAD_REQUEST'), SmsRejectedError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    api.next.push({ status: 200, body: { bulkId: 'bulk-x' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t154] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t155] no base URL or no password stops the connect', async () => {
    attachFetch();
    const noUrl = SmsInfobip.named('no-url')
      .configure({ ...KEYS, baseUrl: '' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noUrl.connect()),
      'leyyo.sms.infobip.missing-base-url',
    );
    const noPassword = SmsInfobip.named('no-password')
      .configure({ ...KEYS, baseUrl: api.url(), password: '' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noPassword.connect()),
      'leyyo.sms.infobip.missing-credentials',
    );
  });
});

describe('the API key', () => {
  test('[sms-t327] an API key goes as App; with a user and password too it is refused', async () => {
    const before = api.requests().length;
    const sms = await connected({
      apiKey: 'velo-api-key',
      username: undefined,
      password: undefined,
    });
    await sms.send({ to: ['+12025550142'], text: 'Your bike waits at the branch.' });
    const [request] = api.requests().slice(before);
    assert.equal(request?.headers.authorization, 'App velo-api-key');
    const both = SmsInfobip.named('both')
      .configure({ ...KEYS, baseUrl: api.url(), apiKey: 'velo-api-key' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(both.connect()),
      'leyyo.sms.infobip.two-credentials',
    );
  });
});

describe('the OAuth token', () => {
  test('[sms-t633] shouldUseToken trades the user for a token in the form body and sends it as Bearer', async () => {
    const before = api.requests().length;
    api.next.push({
      body: { access_token: 'velo-token', token_type: 'Bearer', expires_in: 7200 },
    });
    const sms = await connected({ shouldUseToken: true });
    await sms.send({ to: ['+12025550142'], text: 'Your bike waits at the branch.' });
    await sms.send({ to: ['+12025550143'], text: 'Your bike waits at the branch.' });
    const [grant, ...sends] = api.requests().slice(before);
    assert.equal(grant?.method, 'POST');
    assert.equal(grant.path, '/auth/1/oauth2/token');
    testMatch.same(Object.fromEntries(new URLSearchParams(grant.text)), {
      grant_type: 'client_credentials',
      client_id: KEYS.username,
      client_secret: KEYS.password,
    });
    assert.equal(grant.headers.authorization, undefined);
    // One token for both sends; the password is not sent again.
    testMatch.same(
      sends.map((r) => r.headers.authorization),
      ['Bearer velo-token', 'Bearer velo-token'],
    );
  });
});

describe('package', () => {
  test('[sms-t156] the config', () => {
    assert.equal(SMS_INFOBIP_CONFIG, 'leyyo.sms.infobip.SmsInfobipConfig');
    assert.equal(typeof SmsInfobipConfig, 'function');
  });
});

describe('a token request that fails', () => {
  test('[sms-t1128] a token that does not come, or outlasts callTimeoutMs, leaves the recipients unsent', async () => {
    const sms = await connected({ shouldUseToken: true, callTimeoutMs: 200 });
    for (const answer of [{ status: 503, body: {} }, 'hang'] as const) {
      api.next.push(answer);
      const error = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(error instanceof BaseError);
      testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
    }
  });
});
