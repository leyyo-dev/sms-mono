import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { inspect } from 'node:util';
import { BaseError, provider } from '@leyyo/core';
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
  SMS_LABSMOBILE_BASE_URL,
  SMS_LABSMOBILE_CONFIG,
  SMS_LABSMOBILE_MAX_RECIPIENTS,
  SmsLabsmobile,
  SmsLabsmobileConfig,
  type SmsLabsmobileOptions,
} from '@leyyo/sms-labsmobile';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { balanceOf, bodyOf, errorOf, KEYS, sentOf } from './labsmobile-api.ts';

const api = useFakeApi((request) =>
  request.path === '/json/balance' ? balanceOf() : sentOf(api.delivered),
);

/** The `Authorization` of the tests' account. */
const BASIC = `Basic ${Buffer.from(`${KEYS.username}:${KEYS.apiToken}`).toString('base64')}`;

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A LabsMobile connection to the fake, open. */
async function connected(extra: Partial<SmsLabsmobileOptions> = {}): Promise<SmsLabsmobile> {
  attachFetch();
  const sms = SmsLabsmobile.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t1222] one request to every recipient with Basic; the subid as batch id', async () => {
    const before = api.requests().length;
    const callbackUrl = 'https://hooks.velo.example/sms/labsmobile?secret=k';
    const sms = await connected({ callbackUrl });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123', '+12025550142'],
      text: 'Your bike waits at the branch.',
      sendAt: new Date('2099-04-12T10:00:00.001+02:00'),
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/json/send');
    assert.equal(request.headers.authorization, BASIC);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    testMatch.same(bodyOf(request), {
      message: 'Your bike waits at the branch.',
      recipient: [{ msisdn: '12025550142' }, { msisdn: '447700900123' }],
      tpoa: 'Velo',
      // GMT, rounded up to the second.
      scheduled: '2099-04-12 08:00:01',
      label: 'R-1001',
      ackurl: callbackUrl,
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.messageId === undefined && r.segments === 1));
    assert.ok(sent.messageId.startsWith('65f33a88ceb'));
  });

  test('[sms-t1223] only the given fields; ucs2 and long follow the text; a long reference is dropped', async () => {
    const sms = await connected({ from: undefined });
    const sentBody = async (
      message: Partial<Parameters<SmsLabsmobile['send']>[0]>,
    ): Promise<Record<string, unknown>> => {
      const before = api.requests().length;
      await sms.send({ to: '+12025550142', text: 'Hi', ...message });
      return Object.fromEntries(
        Object.entries(bodyOf(api.requests()[before])).filter(
          ([key]) => key !== 'message' && key !== 'recipient',
        ),
      );
    };
    testMatch.same(await sentBody({}), {});
    testMatch.same(await sentBody({ text: 'a'.repeat(160) }), {});
    testMatch.same(await sentBody({ text: 'a'.repeat(161) }), { long: 1 });
    testMatch.same(await sentBody({ text: 'Bisikletiniz şubede' }), { ucs2: 1 });
    testMatch.same(await sentBody({ text: 'ş'.repeat(71) }), { ucs2: 1, long: 1 });
    testMatch.same(await sentBody({ from: '+12025550100' }), { tpoa: '12025550100' });
    testMatch.same(await sentBody({ reference: 'r'.repeat(255) }), { label: 'r'.repeat(255) });
    testMatch.same(await sentBody({ reference: 'r'.repeat(256) }), {});
  });

  test('[sms-t1224] refused before the call: a template, a validity, too many recipients', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_LABSMOBILE_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(5, '0')}`,
    );
    const cases: [string, Parameters<SmsLabsmobile['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 60 * 60_000 }],
      ['to', { to: many, text: 'Hi' }],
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
  test('[sms-t1225] the codes of LabsMobile first (also in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf('23'), SmsInvalidNumberError],
      [errorOf(23, 400), SmsInvalidNumberError],
      [errorOf('21'), SmsRejectedError],
      [errorOf('24', 400), SmsRejectedError],
      [errorOf('30'), SmsProviderError],
      [errorOf('35'), SmsQuotaError],
      [errorOf(35, 402), SmsQuotaError],
      [errorOf('401'), SmsAuthenticationError],
      [errorOf('403', 403), SmsAuthenticationError],
      // A code LabsMobile does not list: never a success.
      [errorOf('4242'), SmsProviderError],
      [errorOf('4242', 400), SmsRejectedError],
      [{ status: 402, body: 'Payment Required' }, SmsQuotaError],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError],
      // No code, no subid, no JSON.
      [{ status: 200, body: { subid: '65f33a88ceb3d' } }, SmsProviderError],
      [{ status: 200, body: { code: '0' } }, SmsProviderError],
      [{ status: 200, body: '<html>maintenance</html>' }, SmsProviderError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
    }
    for (const status of [200, 400]) {
      api.next.push(errorOf('27', status));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof SmsRejectedError);
      assert.equal(e.params['reason'], '27');
    }
  });

  test('[sms-t1226] a JSON answer sent as a text is read too', async () => {
    const sms = await connected();
    const headers = { 'content-type': 'text/html; charset=utf-8' };
    api.next.push({ status: 200, headers, body: JSON.stringify(sentOf(7).body) });
    const sent = await sms.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(sent.messageId, '65f33a88ceb07');
    api.next.push({ status: 200, headers, body: JSON.stringify(errorOf('35').body) });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsQuotaError);
  });

  test('[sms-t1227] a timeout and a 5xx leave the recipients unknown, a refusal does not; nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 300 });
    const cases: [ReturnType<typeof errorOf> | 'hang', string][] = [
      ['hang', 'unknown'],
      [{ status: 500, body: 'Internal Server Error' }, 'unknown'],
      [errorOf('30'), 'unknown'],
      [errorOf('27'), 'refused'],
      [errorOf('35'), 'unsent'],
    ];
    for (const [answer, state] of cases) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(
        sms.send({ to: ['+12025550142', '+12025550143'], text: 'Hi' }),
      );
      assert.ok(e instanceof BaseError);
      const counts = { accepted: 0, refused: 0, unknown: 0, unsent: 0, [state]: 2 };
      assert.deepEqual(e.params['recipients'], counts, JSON.stringify(answer));
      assert.equal(api.requests().length, before + 1);
    }
  });

  test('[sms-t1228] the token is in no error; a server nothing listens on is unavailable', async () => {
    const sms = await connected();
    api.next.push({ status: 401, body: { code: '401', message: 'Unauthorized' } });
    const refused = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    smses.$testReset();
    const closed = await connected({ baseUrl: 'http://127.0.0.1:9' });
    const unavailable = await testTool.rejectionOf(closed.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(unavailable instanceof SmsUnavailableError);
    for (const e of [refused, unavailable]) {
      const shown = inspect(e, { depth: 12, showHidden: true });
      assert.ok(!shown.includes(KEYS.apiToken));
      assert.ok(!shown.includes(BASIC.slice('Basic '.length)));
    }
  });

  test('[sms-t1229] no username or no API token stops the connect', async () => {
    attachFetch();
    for (const [name, keys] of [
      ['no-username', { username: '', apiToken: KEYS.apiToken }],
      ['no-token', { username: KEYS.username, apiToken: ' ' }],
    ] as const) {
      const sms = SmsLabsmobile.named(name)
        .configure({ ...keys, baseUrl: api.url() })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.labsmobile.missing-credentials',
      );
    }
  });

  test('[sms-t1230] ping reads the credits with the credentials; a refused token fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/json/balance');
    assert.equal(request.headers.authorization, BASIC);
    // The docs leave the code out of a good answer in one place and give it in another.
    api.next.push({ status: 200, body: { credits: 0.89 } });
    await sms.ping();
    api.next.push({ status: 401, body: { code: '401', message: 'Unauthorized' } });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: { code: '401', message: 'Unauthorized' } });
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: 'OK' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });
});

describe('package', () => {
  test('[sms-t1236] the config and the address', () => {
    assert.equal(SMS_LABSMOBILE_CONFIG, 'leyyo.sms.labsmobile.SmsLabsmobileConfig');
    assert.equal(typeof SmsLabsmobileConfig, 'function');
    assert.equal(SMS_LABSMOBILE_BASE_URL, 'https://api.labsmobile.com');
    assert.equal(SMS_LABSMOBILE_MAX_RECIPIENTS, 10_000);
  });
});
