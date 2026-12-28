import { afterEach, describe, test, vi } from 'vitest';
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
  SMS_TURBOSMS_BASE_URL,
  SMS_TURBOSMS_CONFIG,
  SMS_TURBOSMS_MAX_RECIPIENTS,
  SmsTurbosms,
  SmsTurbosmsConfig,
  type SmsTurbosmsOptions,
} from '@leyyo/sms-turbosms';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf, balanceOf, bodyOf, KEYS, refusedOf, sentOf, takenOf } from './turbosms-api.ts';

const api = useFakeApi((request) =>
  request.path === '/user/balance.json' ? balanceOf() : sentOf(request),
);

afterEach(() => {
  vi.useRealTimers();
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A TurboSMS connection to the fake, open. */
async function connected(extra: Partial<SmsTurbosmsOptions> = {}): Promise<SmsTurbosms> {
  attachFetch();
  const sms = SmsTurbosms.configure({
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
  test('[sms-t1282] one JSON request to every recipient with the key as Bearer, SMS only; an id per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Ваш велосипед чекає у відділенні.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/message/send.json');
    assert.equal(request.headers.authorization, `Bearer ${KEYS.token}`);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    testMatch.same(bodyOf(request), {
      recipients: ['12025550142', '447700900123'],
      sms: { sender: 'Velo', text: 'Ваш велосипед чекає у відділенні.' },
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId, r.segments]),
      [
        ['+12025550142', true, 'f83f8868-5e46-c6cf-e4fb-12025550142', 1],
        ['+447700900123', true, 'f83f8868-5e46-c6cf-e4fb-447700900123', 1],
      ],
    );
  });

  test('[sms-t1283] sendAt on the clock of Kyiv with its offset, winter and summer, rounded up to the minute', async () => {
    const sms = await connected();
    const before = api.requests().length;
    // Only the date is faked: the timers of the call run.
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const [now, sendAt] of [
      ['2027-01-10T10:00:00Z', '2027-01-10T22:30:01Z'],
      ['2027-07-10T10:00:00Z', '2027-07-11T07:00:00Z'],
      // Summer time ends on 31 October at 01:00 UTC: 03:30 comes twice.
      ['2027-10-30T10:00:00Z', '2027-10-31T00:30:00Z'],
      ['2027-10-30T10:00:00Z', '2027-10-31T01:30:00Z'],
    ] as const) {
      vi.setSystemTime(new Date(now));
      await sms.send({ to: '+447700900123', text: 'Hi', sendAt: new Date(sendAt) });
    }
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => bodyOf(r)['start_time']),
      [
        '2027-01-11T00:31:00+02:00',
        '2027-07-11T10:00:00+03:00',
        '2027-10-31T03:30:00+03:00',
        '2027-10-31T03:30:00+02:00',
      ],
    );
  });

  test('[sms-t1284] a registered pattern by its id, the variables per recipient; the sender only when given', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const to = ['+12025550142', '+447700900123'];
    await sms.send({ to, template: { id: '12345' } });
    const sent = await sms.send({
      to,
      from: 'Velo',
      template: { id: '12345', data: { '1': '12:00', '2': 'Podil' } },
    });
    testMatch.same(sent.accepted, to);
    const vars = { '1': '12:00', '2': 'Podil' };
    testMatch.same(
      api
        .requests()
        .slice(before)
        .map((r) => bodyOf(r)),
      [
        { recipients: ['12025550142', '447700900123'], sms: { pattern_id: 12345 } },
        {
          sms: {
            sender: 'Velo',
            pattern_id: 12345,
            recipients_vars: { '12025550142': vars, '447700900123': vars },
          },
        },
      ],
    );
  });

  test('[sms-t1285] refused before the call: a sender, a long text, a template, too many recipients, validity, schedule', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_TURBOSMS_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(4, '0')}`,
    );
    const to = '+447700900123';
    const from = 'Velo';
    const cases: [string, Parameters<SmsTurbosms['send']>[0]][] = [
      ['from', { to, text: 'Hi' }],
      ['from', { to, text: 'Hi', from: '+12025550100' }],
      ['text', { to, from, text: 'a'.repeat(1522) }],
      ['text', { to, from, text: 'я'.repeat(662) }],
      ['template', { to, from, template: { id: 'rental-ready' } }],
      ['template', { to, from, template: { id: '12345', data: { branch: 'Podil' } } }],
      ['template', { to, from, template: { id: '12345', data: { '9': 'Podil' } } }],
      ['to', { to: many, from, text: 'Hi' }],
      ['validity', { to, from, text: 'Hi', validityMs: 60 * 60_000 }],
      ['send-at', { to, from, text: 'Hi', sendAt: new Date(Date.now() + 15 * 86_400_000) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ to, from, text: 'a'.repeat(1521) });
    await sms.send({ to, from, text: 'я'.repeat(661) });
  });
});

describe('the recipients of an answer', () => {
  const to = ['+447700900123', '+447700900456'];

  test('[sms-t1286] some refused with their code, matched by number and not by position', async () => {
    const sms = await connected();
    api.next.push(answerOf(802, [takenOf('447700900456', 'id-2'), refusedOf('447700900123', 406)]));
    const sent = await sms.send({ to, text: 'Hi' });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId ?? null, r.reason ?? null]),
      [
        ['+447700900123', false, null, '406'],
        ['+447700900456', true, 'id-2', null],
      ],
    );
    // A number answered twice: taken once, its duplicate ignored.
    api.next.push(
      answerOf(803, [
        refusedOf('447700900123', 407),
        takenOf('447700900123', 'id-1'),
        takenOf('447700900456', 'id-2'),
      ]),
    );
    testMatch.same((await sms.send({ to, text: 'Hi' })).accepted, to);
  });

  test('[sms-t1287] every recipient refused fails with the class of the first code', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [305, SmsInvalidNumberError],
      [404, SmsRejectedError],
      [428, SmsQuotaError],
      [777, SmsProviderError],
    ];
    for (const [code, cls] of cases) {
      api.next.push(answerOf(802, [refusedOf('447700900123', code)]));
      const e = await testTool.rejectionOf(sms.send({ to: '+447700900123', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
      assert.equal(e.params['reason'], String(code));
    }
  });

  test('[sms-t1288] a recipient left out, taken without an id or failed with one is not-answered; unknown when none was accepted', async () => {
    const sms = await connected();
    const first = takenOf('447700900123');
    const noId = { ...takenOf('447700900456'), message_id: null };
    const failedWithId = { ...refusedOf('447700900456', 503), message_id: 'id-2' };
    for (const entries of [[first], [first, noId], [first, failedWithId]]) {
      api.next.push(answerOf(802, entries));
      const sent = await sms.send({ to, text: 'Hi' });
      testMatch.same(sent.accepted, ['+447700900123']);
      assert.equal(sent.results[1]?.reason, 'not-answered');
    }
    for (const reply of [
      answerOf(802, [refusedOf('447700900123', 503), noId]),
      answerOf(800, null),
      answerOf(507, [first, takenOf('447700900456')]),
      answerOf(412, [first]),
    ]) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, `${JSON.stringify(reply.body)}: ${String(e)}`);
      testMatch.same(outcomesOf(e).unknown, to);
      testMatch.same(outcomesOf(e).refused, []);
    }
  });

  test('[sms-t1300] an answer in JSON of another content type is read all the same', async () => {
    const sms = await connected();
    api.next.push({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: JSON.stringify(
        answerOf(
          800,
          to.map((n) => takenOf(n.slice(1))),
        ).body,
      ),
    });
    testMatch.same((await sms.send({ to, text: 'Hi' })).accepted, to);
  });
});

describe('errors', () => {
  test('[sms-t1289] the response_code first (in a 200), then the status; an unknown code is a provider error', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof answerOf>, SmsErrorClass, string?][] = [
      [answerOf(103), SmsAuthenticationError, '103'],
      [answerOf(301), SmsAuthenticationError, '301'],
      [answerOf(401), SmsAuthenticationError, '401'],
      [answerOf(203), SmsQuotaError, '203'],
      [answerOf(438), SmsQuotaError, '438'],
      [answerOf(305), SmsInvalidNumberError, '305'],
      [answerOf(412), SmsRejectedError, '412'],
      [answerOf(427), SmsRejectedError, '427'],
      [answerOf(503), SmsProviderError, '503'],
      [answerOf(9001), SmsProviderError, '9001'],
      [answerOf(1), SmsProviderError, '1'],
      [answerOf(804), SmsProviderError, '804'],
      [answerOf(203, null, 400), SmsQuotaError, '203'],
      [{ status: 200, body: 'OK' }, SmsProviderError],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
      [{ status: 500, body: 'Internal Server Error' }, SmsProviderError],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+447700900123', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply.body));
    }
  });

  test('[sms-t1290] a 5xx and a timeout are unknown; nothing is sent again', async () => {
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

  test('[sms-t1291] a server nothing listens on fails the send as unavailable, its message unsent', async () => {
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

  test('[sms-t1292] no key stops the connect; the key is in no error', async () => {
    attachFetch();
    const empty = SmsTurbosms.named('no-token')
      .configure({ token: ' ', baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(empty.connect()),
      'leyyo.sms.turbosms.missing-token',
    );
    const sms = await connected();
    for (const status of [200, 401]) {
      api.next.push(answerOf(301, null, status));
      const e = await testTool.rejectionOf(sms.send({ to: '+447700900123', text: 'Hi' }));
      assert.ok(!inspect(e, { depth: 10, showHidden: true }).includes(KEYS.token));
    }
  });

  test('[sms-t1293] ping reads the balance with the key; a refused key in a 200 fails it', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'GET');
    assert.equal(request.path, '/user/balance.json');
    assert.equal(request.headers.authorization, `Bearer ${KEYS.token}`);
    api.next.push(answerOf(105));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('package', () => {
  test('[sms-t1294] the config and the address', () => {
    assert.equal(SMS_TURBOSMS_CONFIG, 'leyyo.sms.turbosms.SmsTurbosmsConfig');
    assert.equal(typeof SmsTurbosmsConfig, 'function');
    assert.equal(SMS_TURBOSMS_BASE_URL, 'https://api.turbosms.ua');
    assert.equal(SMS_TURBOSMS_MAX_RECIPIENTS, 5000);
  });
});
