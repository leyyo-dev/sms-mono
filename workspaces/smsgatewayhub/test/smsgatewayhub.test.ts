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
  SMS_SMSGATEWAYHUB_BASE_URL,
  SMS_SMSGATEWAYHUB_CONFIG,
  SMS_SMSGATEWAYHUB_MAX_RECIPIENTS,
  SmsSmsgatewayhub,
  SmsSmsgatewayhubConfig,
  type SmsSmsgatewayhubOptions,
} from '@leyyo/sms-smsgatewayhub';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf, bodyOf, KEYS, sentOf, takenOf } from './smsgatewayhub-api.ts';

const api = useFakeApi(sentOf);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An SMSGatewayHub connection to the fake, open. */
async function connected(extra: Partial<SmsSmsgatewayhubOptions> = {}): Promise<SmsSmsgatewayhub> {
  attachFetch();
  const sms = SmsSmsgatewayhub.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'VELOIN',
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
  test('[sms-t1632] one JSON request, a message per recipient, the key in the body and never in the address; the job as batch id', async () => {
    const before = api.requests().length;
    const sms = await connected({ route: '1' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+447700900123', '+447700900456'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, '/api/mt/SendSMS');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    assert.ok(String(request.headers['content-type']).startsWith('application/json'));
    const message = {
      Text: 'Your bike waits at the branch.',
      DLTTemplateId: KEYS.dltTemplateId,
    };
    testMatch.same(bodyOf(request), {
      Account: {
        APIkey: KEYS.apiKey,
        SenderId: 'VELOIN',
        Channel: '2',
        DCS: '0',
        EntityId: KEYS.entityId,
        Route: '1',
      },
      Messages: [
        { ...message, Number: '447700900123' },
        { ...message, Number: '447700900456' },
      ],
    });
    assert.equal(sent.messageId, '20047');
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId, r.segments]),
      [
        ['+447700900123', true, 'BqTiw66A2UGLFV3D-447700900123', 1],
        ['+447700900456', true, 'BqTiw66A2UGLFV3D-447700900456', 1],
      ],
    );
  });

  test('[sms-t1633] the channels; international without the DLT ids; DCS 8 for a text beyond GSM', async () => {
    const accounts: Readonly<Record<string, string>>[] = [];
    for (const channel of ['transactional', 'promotional', 'otp', 'international'] as const) {
      const sms = await connected({ channel });
      await sms.send({ to: '+447700900123', text: 'नमस्ते' });
      const body = bodyOf(api.requests().at(-1));
      accounts.push(body.Account);
      assert.equal('DLTTemplateId' in (body.Messages[0] ?? {}), channel !== 'international');
      smses.$testReset();
    }
    testMatch.same(
      accounts.map((a) => [a['Channel'], a['DCS'], a['EntityId'] ?? null]),
      [
        ['2', '8', KEYS.entityId],
        ['1', '8', KEYS.entityId],
        ['OTP', '8', KEYS.entityId],
        ['INT', '8', null],
      ],
    );
  });

  test('[sms-t1634] refused before the call: a sender, a template, too many recipients, validity, schedule', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_SMSGATEWAYHUB_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(4, '0')}`,
    );
    const to = '+447700900123';
    const from = 'VELOIN';
    const cases: [string, Parameters<SmsSmsgatewayhub['send']>[0]][] = [
      ['from', { to, text: 'Hi' }],
      ['from', { to, text: 'Hi', from: 'Velo' }],
      ['from', { to, text: 'Hi', from: 'VELO I' }],
      ['from', { to, text: 'Hi', from: '12345' }],
      ['from', { to, text: 'Hi', from: '+12025550100' }],
      ['template', { to, from, template: { id: KEYS.dltTemplateId } }],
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
    // A promotional header is 6 digits.
    const sent = await sms.send({ to: many.slice(1), from: '612345', text: 'Hi' });
    assert.equal(sent.accepted.length, SMS_SMSGATEWAYHUB_MAX_RECIPIENTS);
  });

  test('[sms-t1635] the channel international takes a sender of another length, never a phone number', async () => {
    const sms = await connected({ channel: 'international' });
    await sms.send({ to: '+447700900123', text: 'Hi', from: 'Velo' });
    assert.equal(bodyOf(api.requests().at(-1)).Account['SenderId'], 'Velo');
    const e = await testTool.rejectionOf(
      sms.send({ to: '+447700900123', text: 'Hi', from: '+12025550100' }),
    );
    assert.ok(e instanceof SmsInvalidError);
  });
});

describe('the recipients of an answer', () => {
  const to = ['+447700900123', '+447700900456'];

  test('[sms-t1636] matched by number and not by position; one left out or without an id is not-answered', async () => {
    const sms = await connected();
    api.next.push(answerOf('000', [takenOf('447700900456', 'id-2'), takenOf('447700900123', '1')]));
    const sent = await sms.send({ to, text: 'Hi' });
    testMatch.same(
      sent.results.map((r) => [r.to, r.messageId]),
      [
        ['+447700900123', '1'],
        ['+447700900456', 'id-2'],
      ],
    );
    const first = takenOf('447700900123');
    for (const entries of [
      [first],
      [first, first],
      [first, { Number: '447700900456', MessageId: null }],
      [first, takenOf('447700900789')],
      [first, null],
    ]) {
      api.next.push(answerOf('000', entries));
      const partial = await sms.send({ to, text: 'Hi' });
      testMatch.same(partial.accepted, ['+447700900123']);
      assert.equal(partial.results[1]?.reason, 'not-answered');
    }
  });

  test('[sms-t1637] a success without a message id, or an error with one, leaves every recipient unknown', async () => {
    const sms = await connected();
    for (const [reply, reason] of [
      [answerOf('000', null, 200, '20047'), 'not-answered'],
      [answerOf('000', []), 'not-answered'],
      [answerOf('013', [takenOf('447700900123')]), '013'],
    ] as const) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, `${JSON.stringify(reply.body)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason);
      testMatch.same(outcomesOf(e).unknown, to);
    }
  });

  test('[sms-t1638] the code 0 is a success too, as a number as well; without a job the first id is the batch id', async () => {
    const sms = await connected();
    for (const code of ['0', 0]) {
      api.next.push(answerOf(code, [takenOf('447700900123', 'id-1')], 200, null));
      const sent = await sms.send({ to: '+447700900123', text: 'Hi' });
      assert.equal(sent.messageId, 'id-1');
    }
    // JSON of another content type is read all the same.
    api.next.push({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: JSON.stringify(answerOf('000', [takenOf('447700900123')]).body),
    });
    assert.equal((await sms.send({ to: '+447700900123', text: 'Hi' })).messageId, '20047');
  });
});

describe('errors', () => {
  test('[sms-t1639] the ErrorCode first (in a 200), then the status; an unknown code is a provider error', async () => {
    const sms = await connected();
    type Case = [ReturnType<typeof answerOf>, SmsErrorClass, string?];
    const caseOf = (code: string, cls: SmsErrorClass): Case => [answerOf(code), cls, code];
    const cases: Case[] = [
      ...['001', '007', '008', '009', '010', '011', '014', '015'].map((code) =>
        caseOf(code, SmsAuthenticationError),
      ),
      ...['003', '004', '005', '012', '017', '018', '019', '020'].map((code) =>
        caseOf(code, SmsRejectedError),
      ),
      ...['022', '023', '024', '025', '026', '027'].map((code) => caseOf(code, SmsRejectedError)),
      [answerOf('013'), SmsInvalidNumberError, '013'],
      [answerOf(13), SmsInvalidNumberError, '013'],
      [answerOf('021'), SmsQuotaError, '021'],
      [answerOf('006'), SmsProviderError, '006'],
      [answerOf('002'), SmsProviderError, '002'],
      [answerOf('099'), SmsProviderError, '099'],
      [answerOf('021', null, 400), SmsQuotaError, '021'],
      [answerOf('No SMS to 447700900123'), SmsProviderError, 'not-answered'],
      [{ status: 200, body: 'OK' }, SmsProviderError, 'not-answered'],
      [{ status: 200, body: '' }, SmsProviderError, 'not-answered'],
      [answerOf('000', null, 500), SmsProviderError],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError],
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

  test('[sms-t1640] a 5xx, a generic error and a timeout are unknown; nothing is sent again', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    const to = '+447700900123';
    const before = api.requests().length;
    for (const next of [
      { status: 503, body: 'Service Unavailable' },
      answerOf('006'),
      'hang',
    ] as const) {
      api.next.push(next);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      testMatch.same(outcomesOf(e).unknown, [to]);
    }
    assert.equal(api.requests().length, before + 3);
  });

  test('[sms-t1641] a server nothing listens on fails the send as unavailable, its message unsent', async () => {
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

  test('[sms-t1642] no key, or no DLT id to India, stops the connect; the key is in no error', async () => {
    attachFetch();
    const cases: [string, Partial<SmsSmsgatewayhubOptions>, string][] = [
      ['no-key', { apiKey: ' ' }, 'missing-api-key'],
      ['no-entity', { entityId: undefined }, 'missing-dlt'],
      ['no-template', { dltTemplateId: ' ', channel: 'otp' }, 'missing-dlt'],
    ];
    for (const [name, extra, code] of cases) {
      const sms = SmsSmsgatewayhub.named(name)
        .configure({ ...KEYS, baseUrl: api.url(), ...extra })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        `leyyo.sms.smsgatewayhub.${code}`,
      );
    }
    const sms = await connected({ callTimeoutMs: 200 });
    for (const next of [
      answerOf('007'),
      answerOf('007', null, 401),
      { status: 500, body: 'Internal Server Error' },
      'hang',
    ] as const) {
      api.next.push(next);
      const e = await testTool.rejectionOf(sms.send({ to: '+447700900123', text: 'Hi' }));
      assert.ok(!inspect(e, { depth: 10, showHidden: true }).includes(KEYS.apiKey));
    }
  });

  test('[sms-t1647] ping makes no call, as the balance needs the key in the address', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    assert.equal(api.requests().length, before);
  });
});

describe('package', () => {
  test('[sms-t1648] the config and the address', () => {
    assert.equal(SMS_SMSGATEWAYHUB_CONFIG, 'leyyo.sms.smsgatewayhub.SmsSmsgatewayhubConfig');
    assert.equal(typeof SmsSmsgatewayhubConfig, 'function');
    assert.equal(SMS_SMSGATEWAYHUB_BASE_URL, 'https://www.smsgatewayhub.com');
    assert.equal(SMS_SMSGATEWAYHUB_MAX_RECIPIENTS, 100);
  });
});
