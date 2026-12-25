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
  SMS_SKEBBY_BASE_URL,
  SMS_SKEBBY_CONFIG,
  SMS_SKEBBY_MAX_PARTS,
  SmsSkebby,
  SmsSkebbyConfig,
  type SmsSkebbyOptions,
} from '@leyyo/sms-skebby';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf, BASIC, errorOf, KEYS, LOGIN, ORDER_ID, TAKEN, tokenOf } from './skebby-api.ts';

const api = useFakeApi(answerOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Skebby connection to the fake, open. */
async function connected(extra: Partial<SmsSkebbyOptions> = {}, name = 'main'): Promise<SmsSkebby> {
  attachFetch();
  const sms = SmsSkebby.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t918] one order to every recipient, the keys in their headers; the order id and the parts', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      validityMs: 90 * 60_000 + 1,
      sendAt: new Date('2027-01-02T03:04:05.678Z'),
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/sms');
    assert.equal(request.headers['user_key'], KEYS.userKey);
    assert.equal(request.headers['access_token'], KEYS.accessToken);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(request.body, {
      message_type: 'GP',
      message: 'Your bike waits at the branch.',
      recipient: ['+12025550142', '+447700900123'],
      sender: 'Velo',
      encoding: 'gsm',
      max_fragments: 7,
      truncate: false,
      scheduled_delivery_time: '20270102030405',
      scheduled_delivery_timezone: 'UTC',
      // Minutes, rounded up.
      validity_period_min: 91,
      campaign_name: 'R-1001',
    });
    assert.equal(sent.messageId, ORDER_ID);
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[sms-t919] a Unicode text as ucs2, no sender for a Basic message, a long reference dropped', async () => {
    const before = api.requests().length;
    const sms = await connected({ messageType: 'SI', from: undefined }, 'basic');
    const sent = await sms.send({
      to: '+12025550142',
      text: 'Ciao şube',
      reference: 'r'.repeat(65),
    });
    assert.equal(sent.messageId, ORDER_ID);
    const [request] = api.requests().slice(before);
    testMatch.same(request?.body, {
      message_type: 'SI',
      message: 'Ciao şube',
      recipient: ['+12025550142'],
      encoding: 'ucs2',
      max_fragments: 7,
      truncate: false,
    });
  });

  test('[sms-t920] refused before the call: a template, a long text, a sender on Classic, two parts on Basic', async () => {
    const sms = await connected();
    const classic = await connected({ messageType: 'TI' }, 'classic');
    const basic = await connected({ messageType: 'SI', from: undefined }, 'basic');
    const before = api.requests().length;
    const cases: [string, SmsSkebby, Parameters<SmsSkebby['send']>[0]][] = [
      ['template', sms, { to: '+12025550142', template: { id: 'rental-ready' } }],
      // Over 1000 GSM-7 characters.
      ['text', sms, { to: '+12025550142', text: 'a'.repeat(1001) }],
      // Over 450 UCS-2 characters.
      ['text', sms, { to: '+12025550142', text: 'ş'.repeat(451) }],
      ['from', classic, { to: '+12025550142', text: 'Hi' }],
      ['text', basic, { to: '+12025550142', text: 'a'.repeat(161) }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('the keys', () => {
  test('[sms-t921] with the e-mail and password: one GET /token (Basic) for concurrent sends, its keys kept', async () => {
    const before = api.requests().length;
    const sms = await connected({ ...LOGIN, userKey: undefined, accessToken: undefined }, 'login');
    assert.equal(api.requests().length, before);
    await Promise.all([
      sms.send({ to: '+12025550142', text: 'Hi' }),
      sms.send({ to: '+12025550143', text: 'Hi' }),
    ]);
    await sms.send({ to: '+12025550144', text: 'Hi' });
    const requests = api.requests().slice(before);
    const logins = requests.filter((r) => r.path === '/token');
    assert.equal(logins.length, 1);
    const [token] = logins;
    assert.equal(token?.method, 'GET');
    assert.equal(token.headers.authorization, BASIC);
    assert.equal(token.headers['user_key'], undefined);
    const sends = requests.filter((r) => r.path === '/sms');
    assert.equal(sends.length, 3);
    for (const send of sends) {
      assert.equal(send.headers['user_key'], TAKEN.userKey);
      assert.equal(send.headers['access_token'], TAKEN.accessToken);
      assert.equal(send.headers.authorization, undefined);
    }
  });

  test('[sms-t922] a 401 forgets the taken keys and the next send takes new ones; given keys are kept', async () => {
    const login = await connected(
      { ...LOGIN, userKey: undefined, accessToken: undefined },
      'login',
    );
    let before = api.requests().length;
    api.next.push(tokenOf(), errorOf(401, 'Unauthorized'));
    await assert.rejects(login.send({ to: '+12025550142', text: 'Hi' }), SmsAuthenticationError);
    await login.send({ to: '+12025550142', text: 'Hi' });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => r.path),
      ['/token', '/sms', '/token', '/sms'],
    );
    const given = await connected({}, 'given');
    before = api.requests().length;
    api.next.push(errorOf(401, 'Unauthorized'));
    await assert.rejects(given.send({ to: '+12025550142', text: 'Hi' }), SmsAuthenticationError);
    await given.send({ to: '+12025550142', text: 'Hi' });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => r.path),
      ['/sms', '/sms'],
    );
  });

  test('[sms-t923] a refused login is an authentication error, an answer without both keys a provider error', async () => {
    const login = await connected(
      { ...LOGIN, userKey: undefined, accessToken: undefined },
      'login',
    );
    api.next.push(errorOf(401, 'Unauthorized'));
    await assert.rejects(login.send({ to: '+12025550142', text: 'Hi' }), SmsAuthenticationError);
    for (const body of ['UK0000002', 'UK;', 'a;b;c', '']) {
      api.next.push({ status: 200, headers: { 'content-type': 'text/plain' }, body });
      await assert.rejects(login.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
    }
  });

  test('[sms-t924] ping reads GET /status with the keys', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/status');
    assert.equal(request.headers['user_key'], KEYS.userKey);
    api.next.push(errorOf(404, 'Not found'));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });

  test('[sms-t925] neither the keys nor the login stop the connect', async () => {
    attachFetch();
    for (const options of [
      {},
      { userKey: KEYS.userKey },
      { username: LOGIN.username, password: ' ' },
      { userKey: ' ', accessToken: KEYS.accessToken },
    ]) {
      const none = SmsSkebby.named('none')
        .configure({ ...options, baseUrl: api.url() })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(none.connect()),
        'leyyo.sms.skebby.missing-credentials',
      );
      smses.$testReset();
    }
  });
});

describe('errors', () => {
  test('[sms-t926] the status: 401 and 404 authentication, 400 rejected; an answer that is not OK', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(400, 'Invalid recipient'), SmsRejectedError],
      [errorOf(401), SmsAuthenticationError],
      [errorOf(404, 'User_key not found'), SmsAuthenticationError],
      [errorOf(429), SmsQuotaError],
      [errorOf(500), SmsProviderError],
      [errorOf(502), SmsUnavailableError],
      [errorOf(503), SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(reply.status)}: ${String(e)}`);
    }
    api.next.push({ status: 201, body: { result: 'KO', order_id: 'x' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
    api.next.push({ status: 201, body: { result: 'OK' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t927] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });
});

describe('package', () => {
  test('[sms-t928] the config and the constants', () => {
    assert.equal(SMS_SKEBBY_CONFIG, 'leyyo.sms.skebby.SmsSkebbyConfig');
    assert.equal(SMS_SKEBBY_BASE_URL, 'https://api.skebby.it/API/v1.0/REST');
    assert.equal(SMS_SKEBBY_MAX_PARTS, 7);
    assert.equal(typeof SmsSkebbyConfig, 'function');
  });
});

describe('a login that fails', () => {
  test('[sms-t1125] a login that is down, or outlasts callTimeoutMs, leaves the recipients unsent', async () => {
    const sms = await connected({
      ...LOGIN,
      userKey: undefined,
      accessToken: undefined,
      callTimeoutMs: 200,
    });
    for (const [answer, cls] of [
      [{ status: 503, body: {} }, SmsUnavailableError],
      ['hang', SmsTimeoutError],
    ] as const) {
      api.next.push(answer);
      const error = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(error instanceof cls);
      testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
    }
  });

  test('[sms-t1126] a send that joined the login of another one is not failed by the time limit of that one', async () => {
    const sms = await connected({
      ...LOGIN,
      userKey: undefined,
      accessToken: undefined,
      callTimeoutMs: 400,
    });
    api.next.push('hang');
    const first = testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const second = sms.send({ to: '+447700900123', text: 'Hi' });
    assert.ok((await first) instanceof SmsTimeoutError);
    testMatch.same((await second).accepted, ['+447700900123']);
  });
});
