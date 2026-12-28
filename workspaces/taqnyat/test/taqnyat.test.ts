import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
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
  type SmsRecipientOutcomes,
} from '@leyyo/sms';
import {
  SMS_TAQNYAT_BASE_URL,
  SMS_TAQNYAT_CONFIG,
  SMS_TAQNYAT_MAX_RECIPIENTS,
  SmsTaqnyat,
  SmsTaqnyatConfig,
  type SmsTaqnyatOptions,
} from '@leyyo/sms-taqnyat';
import { attachFetch, useFakeApi } from './fake-api.ts';
import {
  answerOf,
  balanceOf,
  bodyOf,
  errorOf,
  KEYS,
  sentOf,
  unauthorizedOf,
} from './taqnyat-api.ts';

const api = useFakeApi((request) =>
  request.path === '/account/balance' ? balanceOf() : sentOf(request, api.delivered),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Taqnyat connection to the fake, open. */
async function connected(extra: Partial<SmsTaqnyatOptions> = {}): Promise<SmsTaqnyat> {
  attachFetch();
  const sms = SmsTaqnyat.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

/** What became of the recipients of a failed send. */
function outcomesOf(e: unknown): SmsRecipientOutcomes {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as SmsRecipientOutcomes;
}

describe('the request', () => {
  test('[sms-t1262] one JSON message to every recipient with the bearer token; the message id as batch id', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'دراجتك جاهزة في الفرع',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v1/messages');
    assert.equal(request.headers.authorization, `Bearer ${KEYS.token}`);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    testMatch.same(bodyOf(request), {
      sender: 'Velo',
      recipients: ['12025550142', '447700900123'],
      body: 'دراجتك جاهزة في الفرع',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 1 && r.messageId === undefined));
    assert.match(sent.messageId, /^\d+$/);
  });

  test('[sms-t1264] a template by its name, its variables only when given', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({
      to: '+447700900123',
      template: { id: 'rental-ready', data: { branch: 'Olaya' } },
    });
    await sms.send({ to: '+447700900123', template: { id: 'welcome' } });
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => bodyOf(r)),
      [
        {
          sender: 'Velo',
          recipients: ['447700900123'],
          templateName: 'rental-ready',
          variables: { branch: 'Olaya' },
        },
        { sender: 'Velo', recipients: ['447700900123'], templateName: 'welcome' },
      ],
    );
  });

  test('[sms-t1265] refused before the call: no sender, a phone as one, too many recipients, validity, a send time', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_TAQNYAT_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(4, '0')}`,
    );
    const to = '+447700900123';
    const soon = new Date(Date.now() + 60 * 60_000);
    const cases: [string, Parameters<SmsTaqnyat['send']>[0]][] = [
      ['from', { to, text: 'Hi' }],
      ['from', { to, text: 'Hi', from: '+12025550100' }],
      ['to', { to: many, text: 'Hi', from: 'Velo' }],
      ['validity', { to, text: 'Hi', from: 'Velo', validityMs: 60 * 60_000 }],
      ['send-at', { to, text: 'Hi', from: 'Velo', sendAt: soon }],
      ['send-at', { to, template: { id: 'welcome' }, from: 'Velo', sendAt: soon }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('the recipients of an answer', () => {
  const to = ['+447700900123', '+447700900456'];

  test('[sms-t1266] a rejected number is refused, matched by number and not by position', async () => {
    const sms = await connected();
    api.next.push(answerOf(['447700900456'], ['447700900123']));
    const sent = await sms.send({ to, text: 'Hi' });
    testMatch.same(sent.accepted, ['+447700900456']);
    testMatch.same(sent.refused, ['+447700900123']);
    assert.equal(sent.results[0]?.reason, 'rejected');
    api.next.push(answerOf([], ['447700900123', '447700900456']));
    const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    testMatch.same(outcomesOf(e).refused, to);
  });

  test('[sms-t1267] masked numbers count when none was refused; one left out is not-answered, unknown when none was accepted', async () => {
    const sms = await connected();
    api.next.push(answerOf(['447********', '447********']));
    testMatch.same((await sms.send({ to, text: 'Hi' })).accepted, to);
    for (const reply of [
      answerOf(['447700900123']),
      answerOf(['447700900123', '447700900456'], ['447700900456']),
    ]) {
      api.next.push(reply);
      const sent = await sms.send({ to, text: 'Hi' });
      testMatch.same(sent.accepted, ['+447700900123']);
      assert.equal(sent.results[1]?.reason, 'not-answered');
    }
    for (const reply of [
      answerOf([]),
      answerOf(['447********'], ['447********']),
      { status: 201, body: { statusCode: 201, messageId: 1 } },
      { status: 201, body: { ...(sentBody(to) as object), messageId: null } },
    ]) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, `${JSON.stringify(reply.body)}: ${String(e)}`);
      testMatch.same(outcomesOf(e).unknown, to);
      testMatch.same(outcomesOf(e).refused, []);
    }
  });

  test('[sms-t1276] an answer in JSON of another content type is read all the same', async () => {
    const sms = await connected();
    api.next.push({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: JSON.stringify(sentBody(to)),
    });
    testMatch.same((await sms.send({ to, text: 'Hi' })).accepted, to);
  });
});

/** The body of an answer that took every number of `to`. */
function sentBody(to: readonly string[]): unknown {
  return answerOf(to.map((n) => n.slice(1))).body;
}

describe('errors', () => {
  test('[sms-t1268] the codes and the texts of the error table first (also in a 200), then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass, string?][] = [
      [errorOf('Your balance is 0'), SmsQuotaError, '2'],
      [errorOf('SMS-API not responding , please try again'), SmsUnavailableError, '6'],
      [errorOf('Sender Name not active .'), SmsAuthenticationError, '14'],
      [errorOf('Mobile(s) number(s) is not specified or incorrect'), SmsInvalidNumberError, '15'],
      [errorOf('this ip Not authorized to using the API'), SmsAuthenticationError, '102'],
      [errorOf('Anything', 3), SmsQuotaError, '3'],
      [errorOf('Error while checking the template', 130), SmsProviderError, '130'],
      [errorOf('Missing variable: branch', 135), SmsRejectedError, '135'],
      [errorOf('A new text'), SmsRejectedError],
      [errorOf('Your balance is not enough', undefined, 200), SmsQuotaError, '3'],
      [errorOf('A new text', 999, 200), SmsProviderError],
      [unauthorizedOf(), SmsAuthenticationError],
      [unauthorizedOf(200), SmsAuthenticationError],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError],
      [{ status: 200, body: 'OK' }, SmsProviderError],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+447700900123', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply.body));
    }
  });

  test('[sms-t1269] a 5xx and a timeout are unknown; nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const to = '+447700900123';
    const before = api.requests().length;
    for (const next of [{ status: 503, body: 'Service Unavailable' }, 'hang'] as const) {
      api.next.push(next);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      testMatch.same(outcomesOf(e).unknown, [to]);
    }
    assert.equal(api.requests().length, before + 2);
  });

  test('[sms-t1270] a server nothing listens on fails the send as unavailable, its message unsent', async () => {
    // A port that was free a moment ago: refused, unlike the ports fetch itself blocks.
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');
    const sms = await connected({ baseUrl: `http://127.0.0.1:${String(port)}` });
    const e = await testTool.rejectionOf(sms.send({ to: '+447700900123', text: 'Hi' }));
    assert.ok(e instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(e).unsent, ['+447700900123']);
  });

  test('[sms-t1271] no token stops the connect; the token is in no error', async () => {
    attachFetch();
    const empty = SmsTaqnyat.named('no-token')
      .configure({ token: ' ', baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(empty.connect()),
      'leyyo.sms.taqnyat.missing-token',
    );
    const sms = await connected();
    for (const reply of [unauthorizedOf(), unauthorizedOf(200)]) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+447700900123', text: 'Hi' }));
      assert.ok(!inspect(e, { depth: 10, showHidden: true }).includes(KEYS.token));
    }
  });

  test('[sms-t1272] ping reads the balance with the token; a refused token fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/account/balance');
    assert.equal(request.headers.authorization, `Bearer ${KEYS.token}`);
    for (const status of [401, 200]) {
      api.next.push(unauthorizedOf(status));
      await assert.rejects(sms.ping(), SmsAuthenticationError);
    }
  });
});

describe('package', () => {
  test('[sms-t1273] the config and the address; no delivery reports', async () => {
    assert.equal(SMS_TAQNYAT_CONFIG, 'leyyo.sms.taqnyat.SmsTaqnyatConfig');
    assert.equal(typeof SmsTaqnyatConfig, 'function');
    assert.equal(SMS_TAQNYAT_BASE_URL, 'https://api.taqnyat.sa');
    assert.equal(SMS_TAQNYAT_MAX_RECIPIENTS, 1000);
    const sms = await connected();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: '{}' })),
      'leyyo.sms.report.unsupported',
    );
  });
});
