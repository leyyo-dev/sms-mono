import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createServer, type AddressInfo } from 'node:net';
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
  type SmsMessage,
} from '@leyyo/sms';
import {
  SMS_SMSEAGLE_CONFIG,
  SmsSmseagle,
  SmsSmseagleConfig,
  type SmsSmseagleOptions,
} from '@leyyo/sms-smseagle';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { bodyOf, errorOf, fieldOf, KEYS, queuedOf, sentOf } from './smseagle-api.ts';

const api = useFakeApi(sentOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

const ANN = '+12025550142';
const BEN = '+447700900123';
const CEM = '+447700900456';

/** An SMSEagle connection to the fake, open. */
async function connected(extra: Partial<SmsSmseagleOptions> = {}): Promise<SmsSmseagle> {
  attachFetch();
  const sms = SmsSmseagle.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

/** An address of this machine nothing listens on: a port that was just closed. */
async function closedAddress(): Promise<string> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return `http://127.0.0.1:${String(port)}`;
}

describe('the request', () => {
  test('[sms-t1478] one JSON body to every recipient, the key in access-token, an id per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected({ modemNo: 2, priority: 9 });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [ANN, BEN],
      text: 'Your bike waits at the branch.',
      // Half a second over: rounded up, never early.
      sendAt: new Date('2027-03-01T09:30:00.500Z'),
      validityMs: 30 * 60_000,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/api/v2/messages/sms');
    assert.equal(request.headers['access-token'], KEYS.accessToken);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    testMatch.same(bodyOf(request), {
      to: [ANN, BEN],
      text: 'Your bike waits at the branch.',
      encoding: 'standard',
      date: '2027-03-01T09:30:01+00:00',
      validity: '30m',
      oid: 'R-1001',
      priority: 9,
      modem_no: 2,
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId, r.segments]),
      [
        [ANN, true, '1821', 1],
        [BEN, true, '1822', 1],
      ],
    );
  });

  test('[sms-t1479] only the given fields; unicode for a UCS-2 text; a reference too long for oid is dropped', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: ANN, text: 'Şubede', reference: 'R'.repeat(37) });
    await sms.send({ to: ANN, text: 'Hi', reference: 'R'.repeat(36), validityMs: 28 * 86_400_000 });
    const [first, second] = api.requests().slice(before).map(bodyOf);
    testMatch.same(first, { to: [ANN], text: 'Şubede', encoding: 'unicode' });
    testMatch.same(second, {
      to: [ANN],
      text: 'Hi',
      encoding: 'standard',
      validity: '4w',
      oid: 'R'.repeat(36),
    });
  });

  test('[sms-t1480] refused before the call: a template, a sender, a validity the device does not list', async () => {
    const sms = await connected();
    const own = SmsSmseagle.named('own-from')
      .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo' })
      .attach();
    await own.connect();
    const before = api.requests().length;
    const cases: [string, SmsSmseagle, SmsMessage][] = [
      ['template', sms, { to: ANN, template: { id: 'rental-ready' } }],
      ['from', sms, { to: ANN, text: 'Hi', from: 'Velo' }],
      ['from', sms, { to: ANN, text: 'Hi', from: BEN }],
      ['from', own, { to: ANN, text: 'Hi' }],
      ['validity', sms, { to: ANN, text: 'Hi', validityMs: 15 * 60_000 }],
      ['validity', sms, { to: ANN, text: 'Hi', validityMs: 60 * 60_000 + 1 }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t1481] the address of the device with a path of its own, with /api/v2 or a slash at its end', async () => {
    const sms = await connected();
    await sms.close();
    for (const [index, end] of ['/', '/api/v2', '/api/v2/', '/index.php'].entries()) {
      const before = api.requests().length;
      const own = SmsSmseagle.named(`end-${String(index)}`)
        .configure({ ...KEYS, baseUrl: `${api.url()}${end}` })
        .attach();
      await own.connect();
      await own.send({ to: ANN, text: 'Hi' });
      assert.equal(
        api.requests()[before]?.url,
        `${end === '/index.php' ? end : ''}/api/v2/messages/sms`,
      );
    }
  });
});

describe('the answer', () => {
  test('[sms-t1482] read by number, not by position: queued, another status, left out, named twice', async () => {
    const sms = await connected();
    api.next.push({
      status: 200,
      body: [
        // Another form of the number, and a number nobody asked for.
        { ...queuedOf('00447700900123', 7), status: 'Queued' },
        queuedOf('+12025550199', 8),
        { status: 'error', message: 'Something', number: ANN, id: 0 },
        queuedOf(ANN, 9),
      ],
    });
    const sent = await sms.send({ to: [ANN, BEN, CEM], text: 'Hi' });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId, r.reason]),
      [
        [ANN, true, '9', undefined],
        [BEN, true, '7', undefined],
        [CEM, false, undefined, 'not-answered'],
      ],
    );
    api.next.push({
      status: 200,
      body: [queuedOf(ANN, 10), { status: 'error', message: 'No', number: BEN, id: 0 }],
    });
    const second = await sms.send({ to: [ANN, BEN], text: 'Hi' });
    testMatch.same(second.refused, [BEN]);
    assert.equal(second.results[1]?.reason, 'status-error');
  });

  test('[sms-t1483] a single answer belongs to a single recipient, whatever form its number has', async () => {
    const sms = await connected();
    api.next.push({ status: 200, body: [queuedOf('7700900123', 11)] });
    const sent = await sms.send({ to: BEN, text: 'Hi' });
    assert.equal(sent.results[0]?.messageId, '11');
    // Not for several: nobody is taken for accepted.
    api.next.push({ status: 200, body: [queuedOf('7700900123', 12)] });
    const e = await testTool.rejectionOf(sms.send({ to: [ANN, BEN], text: 'Hi' }));
    assert.ok(e instanceof SmsProviderError);
    testMatch.same(outcomesOf(e)['unknown'], [ANN, BEN]);
  });

  test('[sms-t1484] a 200 that queued nothing is an error and leaves the recipient unknown', async () => {
    const sms = await connected();
    const cases: [unknown, string | undefined][] = [
      [[], 'not-answered'],
      [{}, 'not-answered'],
      ['<html></html>', 'not-answered'],
      [{ message: 'Unknown method.' }, 'not-answered'],
      // The id of a simulated message.
      [[queuedOf(ANN, 0)], 'not-answered'],
      [[{ status: 'queued', message: 'OK', number: ANN }], 'not-answered'],
      [[{ status: 'error', message: 'No modem', number: ANN, id: 3 }], 'status-error'],
      // A text is no status: it stays out of the reason.
      [[{ status: `no way to ${ANN}`, number: ANN, id: 3 }], 'not-answered'],
    ];
    for (const [body, reason] of cases) {
      api.next.push({ status: 200, body });
      const e = await testTool.rejectionOf(sms.send({ to: ANN, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, `${JSON.stringify(body)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(body));
      testMatch.same(outcomesOf(e)['unknown'], [ANN]);
    }
  });
});

describe('errors', () => {
  test('[sms-t1485] the field a 400 names, then the status', async () => {
    const sms = await connected();
    const cases: [FakeAnswer, SmsErrorClass, string | undefined][] = [
      [fieldOf('to'), SmsInvalidNumberError, 'smseagle-to'],
      [fieldOf('to[0]'), SmsInvalidNumberError, 'smseagle-to'],
      [fieldOf('recipients'), SmsRejectedError, 'smseagle-recipients'],
      [fieldOf('text'), SmsRejectedError, 'smseagle-text'],
      [fieldOf('modem_no'), SmsRejectedError, 'smseagle-modem_no'],
      [fieldOf('velo'), SmsRejectedError, undefined],
      [errorOf(400, 'Bad request'), SmsRejectedError, undefined],
      [errorOf(401, 'Invalid API key.'), SmsAuthenticationError, undefined],
      [errorOf(403, 'User has no access to this method.'), SmsAuthenticationError, undefined],
      [{ status: 404, body: '' }, SmsRejectedError, undefined],
      [errorOf(405, 'Unknown method.'), SmsRejectedError, undefined],
      [errorOf(429, 'Too many'), SmsQuotaError, undefined],
      [{ status: 500, body: '' }, SmsProviderError, undefined],
      [{ status: 503, body: '' }, SmsUnavailableError, undefined],
      [{ status: 504, body: '' }, SmsTimeoutError, undefined],
      // Under an error status nothing is a success.
      [{ status: 500, body: [queuedOf(ANN, 5)] }, SmsProviderError, undefined],
    ];
    for (const [answer, cls, reason] of cases) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ANN, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(answer));
    }
  });

  test('[sms-t1486] a timeout and a 5xx leave every recipient unknown, a device not reached unsent; nothing goes twice', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    for (const answer of ['hang', { status: 500, body: '' }, { status: 503, body: '' }] as const) {
      const before = api.requests().length;
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: [ANN, BEN], text: 'Hi' }));
      testMatch.same(outcomesOf(e)['unknown'], [ANN, BEN]);
      assert.equal(api.requests().length, before + 1);
    }
    const off = SmsSmseagle.named('off')
      .configure({ ...KEYS, baseUrl: await closedAddress() })
      .attach();
    await off.connect();
    const e = await testTool.rejectionOf(off.send({ to: ANN, text: 'Hi' }));
    assert.ok(e instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(e)['unsent'], [ANN]);
  });

  test('[sms-t1487] the key is in no address and in no error, however a call fails', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const off = SmsSmseagle.named('off')
      .configure({ ...KEYS, baseUrl: await closedAddress() })
      .attach();
    await off.connect();
    const failures: [SmsSmseagle, FakeAnswer | undefined][] = [
      [sms, errorOf(401, 'Invalid API key.')],
      [sms, { status: 500, body: '' }],
      [sms, 'hang'],
      [off, undefined],
    ];
    for (const [connection, answer] of failures) {
      const runs = [() => connection.send({ to: ANN, text: 'Hi' }), () => connection.ping()];
      for (const run of runs) {
        if (answer !== undefined) {
          api.next.push(answer);
        }
        const e = await testTool.rejectionOf(run);
        const text = inspect(e, { depth: 20, showHidden: true, maxStringLength: null });
        assert.equal(text.includes(KEYS.accessToken), false, String(e));
      }
    }
    assert.ok(api.requests().every((r) => !r.url.includes('velo')));
  });
});

describe('connect and ping', () => {
  test('[sms-t1488] ping reads the software version of the device', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.url, '/api/v2/device/version');
    assert.equal(request.headers['access-token'], KEYS.accessToken);
    api.next.push(errorOf(403, 'User has no access to this method.'));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t1489] no address, no key, or a modem or priority out of its range stops the connect', async () => {
    attachFetch();
    const baseUrl = api.url();
    const cases: [string, SmsSmseagleOptions][] = [
      ['missing-base-url', { ...KEYS, baseUrl: ' ' }],
      ['missing-credentials', { baseUrl, accessToken: ' ' }],
      ['out-of-range', { ...KEYS, baseUrl, modemNo: 0 }],
      ['out-of-range', { ...KEYS, baseUrl, modemNo: 9 }],
      ['out-of-range', { ...KEYS, baseUrl, priority: 10 }],
      ['out-of-range', { ...KEYS, baseUrl, priority: 1.5 }],
    ];
    for (const [index, [code, options]] of cases.entries()) {
      const sms = SmsSmseagle.named(`wrong-${String(index)}`)
        .configure(options)
        .attach();
      assert.equal(await testTool.rejectionCodeOf(sms.connect()), `leyyo.sms.smseagle.${code}`);
    }
  });
});

describe('package', () => {
  test('[sms-t1490] the config', () => {
    assert.equal(SMS_SMSEAGLE_CONFIG, 'leyyo.sms.smseagle.SmsSmseagleConfig');
    assert.equal(typeof SmsSmseagleConfig, 'function');
  });
});
