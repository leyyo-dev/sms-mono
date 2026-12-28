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
  SMS_UNISENDER_BASE_URL,
  SMS_UNISENDER_CONFIG,
  SMS_UNISENDER_MAX_RECIPIENTS,
  SmsUnisender,
  SmsUnisenderConfig,
  type SmsUnisenderOptions,
} from '@leyyo/sms-unisender';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, formOf, KEYS, resultOf, sentOf, takenOf } from './unisender-api.ts';

const api = useFakeApi(sentOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Unisender connection to the fake, open. */
async function connected(extra: Partial<SmsUnisenderOptions> = {}): Promise<SmsUnisender> {
  attachFetch();
  const sms = SmsUnisender.configure({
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
  test('[sms-t1654] one form to every recipient, the key in the body and never in the address; an id per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Ваш велосипед ждёт: 1 + 1 & 50%',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/en/api/sendSms');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(
      String(request.headers['content-type']).startsWith('application/x-www-form-urlencoded'),
    );
    testMatch.same(formOf(request), {
      format: 'json',
      api_key: KEYS.apiKey,
      phone: '12025550142,447700900123',
      sender: 'Velo',
      text: 'Ваш велосипед ждёт: 1 + 1 & 50%',
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId, r.segments]),
      [
        ['+12025550142', true, '142460906', 1],
        ['+447700900123', true, '142460907', 1],
      ],
    );
  });

  test('[sms-t1655] one recipient: the result is an object', async () => {
    const sms = await connected();
    const sent = await sms.send({ to: '+447700900123', text: 'Hi', from: 'Velo-Bikes' });
    assert.equal(formOf(api.requests().at(-1))['sender'], 'Velo-Bikes');
    assert.equal(sent.messageId, '142460906');
    testMatch.same(sent.accepted, ['+447700900123']);
  });

  test('[sms-t1656] refused before the call: a sender, a long text, a template, too many recipients, validity, schedule', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_UNISENDER_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(4, '0')}`,
    );
    const to = '+447700900123';
    const from = 'Velo';
    const cases: [string, Parameters<SmsUnisender['send']>[0]][] = [
      ['from', { to, text: 'Hi' }],
      ['from', { to, text: 'Hi', from: 'Ve' }],
      ['from', { to, text: 'Hi', from: 'Velo Bikes' }],
      ['from', { to, text: 'Hi', from: '12345' }],
      ['from', { to, text: 'Hi', from: '+12025550100' }],
      ['text', { to, from, text: 'я'.repeat(1001) }],
      ['template', { to, from, template: { id: 'rental-ready' } }],
      ['to', { to: many, from, text: 'Hi' }],
      ['validity', { to, from, text: 'Hi', validityMs: 60 * 60_000 }],
      ['send-at', { to, from, text: 'Hi', sendAt: new Date(Date.now() + 60 * 60_000) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    const sent = await sms.send({ to: many.slice(1), from, text: 'я'.repeat(1000) });
    assert.equal(sent.accepted.length, SMS_UNISENDER_MAX_RECIPIENTS);
  });
});

describe('the recipients of an answer', () => {
  const to = ['+447700900123', '+447700900456'];
  const refused = (phone: string, code: string): object => ({ phone, error: 'fake', code });

  test('[sms-t1657] matched by number and not by position; some refused with their code', async () => {
    const sms = await connected();
    api.next.push(
      resultOf([takenOf('447700900456', 2), refused('447700900123', 'unsubscribed_globally')]),
    );
    const sent = await sms.send({ to, text: 'Hi' });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId ?? null, r.reason ?? null]),
      [
        ['+447700900123', false, null, 'unsubscribed_globally'],
        ['+447700900456', true, '2', null],
      ],
    );
    // A number answered twice was taken when one of its answers says so; `+` makes no difference.
    api.next.push(
      resultOf([
        refused('447700900123', 'has_been_sent'),
        takenOf('+447700900123', 1),
        takenOf('447700900456', 2),
      ]),
    );
    testMatch.same((await sms.send({ to, text: 'Hi' })).accepted, to);
  });

  test('[sms-t1658] every recipient refused fails with the class of the first code', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['dest_invalid', SmsInvalidNumberError],
      ['has_been_sent', SmsRejectedError],
    ];
    for (const [code, cls] of cases) {
      api.next.push(resultOf(to.map((n) => refused(n.slice(1), code))));
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof cls, `${code}: ${String(e)}`);
      assert.equal(e.params['reason'], code);
    }
  });

  test('[sms-t1659] a recipient left out, without an id or with an unclear code is not-answered; unknown when none was accepted', async () => {
    const sms = await connected();
    const first = takenOf('447700900123');
    const unclear = [
      [],
      [{ phone: '447700900456' }],
      [refused('447700900456', 'unspecified')],
      [refused('447700900456', 'velo')],
      [{ ...takenOf('447700900456'), code: 'dest_invalid' }],
      [takenOf('447700900789')],
      [null],
    ];
    for (const entries of unclear) {
      api.next.push(resultOf([first, ...entries]));
      const sent = await sms.send({ to, text: 'Hi' });
      testMatch.same(sent.accepted, ['+447700900123']);
      assert.equal(sent.results[1]?.reason, 'not-answered');
    }
    for (const result of [
      [],
      null,
      '',
      [refused('447700900123', 'dest_invalid')],
      [takenOf('447700900789')],
    ]) {
      api.next.push(resultOf(result));
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, `${JSON.stringify(result)}: ${String(e)}`);
      assert.equal(e.params['reason'], 'not-answered');
      testMatch.same(outcomesOf(e).unknown, to);
    }
  });

  test('[sms-t1660] a code about one recipient on a call to several leaves all of them unknown', async () => {
    const sms = await connected();
    for (const code of ['dest_invalid', 'has_been_sent', 'unsubscribed_globally']) {
      for (const status of [200, 400]) {
        api.next.push(errorOf(code, status));
        const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
        assert.ok(e instanceof SmsProviderError, `${code}: ${String(e)}`);
        assert.equal(e.params['reason'], code);
        testMatch.same(outcomesOf(e).unknown, to);
      }
    }
    // A code about the call says that nothing went.
    api.next.push(errorOf('not_enough_money'));
    testMatch.same(outcomesOf(await testTool.rejectionOf(sms.send({ to, text: 'Hi' }))).unsent, to);
  });
});

describe('errors', () => {
  test('[sms-t1661] the code first (in a 200), then the status; an unknown code is a provider error', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass, string?][] = [
      [errorOf('invalid_api_key'), SmsAuthenticationError, 'invalid_api_key'],
      [errorOf('access_denied'), SmsAuthenticationError, 'access_denied'],
      [errorOf('not_enough_money'), SmsQuotaError, 'not_enough_money'],
      [
        errorOf('api_call_limit_exceeded_for_api_key'),
        SmsQuotaError,
        'api_call_limit_exceeded_for_api_key',
      ],
      [errorOf('api_call_limit_exceeded_for_ip'), SmsQuotaError, 'api_call_limit_exceeded_for_ip'],
      [errorOf('dest_invalid'), SmsInvalidNumberError, 'dest_invalid'],
      [errorOf('src_invalid'), SmsRejectedError, 'src_invalid'],
      [errorOf('invalid_arg'), SmsRejectedError, 'invalid_arg'],
      [errorOf('unknown_method'), SmsRejectedError, 'unknown_method'],
      [errorOf('has_been_sent'), SmsRejectedError, 'has_been_sent'],
      [errorOf('unsubscribed_globally'), SmsRejectedError, 'unsubscribed_globally'],
      [errorOf('retry_later'), SmsUnavailableError, 'retry_later'],
      [errorOf('unspecified'), SmsProviderError, 'unspecified'],
      [errorOf('velo_code'), SmsProviderError, 'velo_code'],
      [errorOf('invalid_api_key', 400), SmsAuthenticationError, 'invalid_api_key'],
      // A code that is a text stays out of the reason.
      [errorOf('No SMS to 447700900123'), SmsProviderError],
      [{ status: 200, body: { error: 'fake' } }, SmsProviderError],
      [{ status: 200, body: 'OK' }, SmsProviderError, 'not-answered'],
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

  test('[sms-t1662] a 5xx and a timeout are unknown; nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const to = '+447700900123';
    const before = api.requests().length;
    for (const next of [
      { status: 503, body: 'Service Unavailable' },
      errorOf('retry_later'),
      'hang',
    ] as const) {
      api.next.push(next);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      testMatch.same(outcomesOf(e).unknown, [to]);
    }
    assert.equal(api.requests().length, before + 3);
  });

  test('[sms-t1663] a server nothing listens on fails the send as unavailable, its message unsent', async () => {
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

  test('[sms-t1664] no key stops the connect; the key is in no error', async () => {
    attachFetch();
    const empty = SmsUnisender.named('no-key')
      .configure({ apiKey: ' ', baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(empty.connect()),
      'leyyo.sms.unisender.missing-api-key',
    );
    const sms = await connected({ callTimeoutMs: 200 });
    for (const next of [
      errorOf('invalid_api_key'),
      errorOf('invalid_api_key', 401),
      { status: 500, body: 'Internal Server Error' },
      'hang',
    ] as const) {
      api.next.push(next);
      const e = await testTool.rejectionOf(sms.send({ to: '+447700900123', text: 'Hi' }));
      assert.ok(!inspect(e, { depth: 10, showHidden: true }).includes(KEYS.apiKey));
    }
  });

  test('[sms-t1671] ping makes no call; an answer in JSON of another content type is read all the same', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    assert.equal(api.requests().length, before);
    api.next.push({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: JSON.stringify({ result: takenOf('447700900123') }),
    });
    const sent = await sms.send({ to: '+447700900123', text: 'Hi' });
    assert.equal(sent.messageId, '142460906');
  });
});

describe('package', () => {
  test('[sms-t1672] the config and the address', () => {
    assert.equal(SMS_UNISENDER_CONFIG, 'leyyo.sms.unisender.SmsUnisenderConfig');
    assert.equal(typeof SmsUnisenderConfig, 'function');
    assert.equal(SMS_UNISENDER_BASE_URL, 'https://api.unisender.com');
    assert.equal(SMS_UNISENDER_MAX_RECIPIENTS, 150);
  });
});
