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
  SMS_CM_BASE_URL,
  SMS_CM_CONFIG,
  SMS_CM_MAX_PARTS,
  SmsCm,
  SmsCmConfig,
  type SmsCmOptions,
} from '@leyyo/sms-cm';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, KEYS, rejected, sentOf, type FakeOutcome } from './cm-api.ts';

/** The outcomes the fake answers for the recipients of the next send. */
let outcomes: FakeOutcome[] = [];

const api = useFakeApi((request) => sentOf(request, outcomes, 2));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  outcomes = [];
});

/** A CM.com connection to the fake, open. */
async function connected(extra: Partial<SmsCmOptions> = {}): Promise<SmsCm> {
  attachFetch();
  const sms = SmsCm.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

/** The first message of the body of a request. */
function msgOf(body: unknown): Record<string, unknown> {
  const msg = (body as { messages: { msg: Record<string, unknown>[] } }).messages.msg[0];
  assert.ok(msg !== undefined);
  return msg;
}

describe('the request', () => {
  test('[sms-t707] one message to every recipient on the SMS channel, the token in its header; the reference and parts', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      validityMs: 90 * 60_000 + 1,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v1.0/message');
    assert.equal(request.headers['x-cm-producttoken'], KEYS.productToken);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    const msg = msgOf(request.body);
    const reference = msg['reference'];
    assert.ok(typeof reference === 'string' && /^[0-9a-f]{32}$/.test(reference));
    testMatch.same(request.body, {
      messages: {
        msg: [
          {
            from: '0012025550100',
            to: [{ number: '0012025550142' }, { number: '00447700900123' }],
            body: { type: 'auto', content: 'Your bike waits at the branch.' },
            reference,
            allowedChannels: ['SMS'],
            minimumNumberOfMessageParts: 1,
            maximumNumberOfMessageParts: 8,
            // Minutes, rounded up.
            validity: '91m',
            customGrouping: 'R-1001',
          },
        ],
      },
    });
    assert.equal(sent.messageId, reference);
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 2));
  });

  test('[sms-t708] an alphanumeric sender as it is; a new reference per send; a long reference dropped', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: 'Velo' });
    await sms.send({ to: '+12025550142', text: 'Hi', reference: 'r'.repeat(101) });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const [first, second] = api.requests().slice(before);
    const msg = msgOf(first?.body);
    testMatch.same(msg, {
      from: 'Velo',
      to: [{ number: '0012025550142' }],
      body: { type: 'auto', content: 'Hi' },
      reference: msg['reference'],
      allowedChannels: ['SMS'],
      minimumNumberOfMessageParts: 1,
      maximumNumberOfMessageParts: 8,
    });
    assert.notEqual(msgOf(second?.body)['reference'], msg['reference']);
  });

  test('[sms-t709] a rejected recipient is a refused result with its code', async () => {
    const sms = await connected();
    outcomes = [rejected(303)];
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    testMatch.same(sent.accepted, ['+447700900123']);
    testMatch.same(sent.refused, ['+12025550142']);
    assert.equal(sent.results[0]?.reason, '303');
  });

  test('[sms-t710] every recipient rejected: the class of the first code', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [301, SmsAuthenticationError],
      [302, SmsInvalidNumberError],
      [303, SmsInvalidNumberError],
      [304, SmsRejectedError],
      [307, SmsRejectedError],
      [401, SmsRejectedError],
      [402, SmsRejectedError],
      [403, SmsRejectedError],
      [102, SmsQuotaError],
      [999, SmsProviderError],
      [398, SmsRejectedError],
    ];
    for (const [code, cls] of cases) {
      outcomes = [rejected(code)];
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
      assert.equal(e.params['reason'], String(code));
    }
  });

  test('[sms-t711] refused before the call: a template, a long text, a send time, a long validity, no sender', async () => {
    const sms = await connected();
    const noFrom = SmsCm.named('no-from')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await noFrom.connect();
    const before = api.requests().length;
    const cases: [string, SmsCm, Parameters<SmsCm['send']>[0]][] = [
      ['template', sms, { to: '+12025550142', template: { id: 'rental-ready' } }],
      // 9 parts of 153 GSM-7 characters.
      ['text', sms, { to: '+12025550142', text: 'a'.repeat(153 * 8 + 1) }],
      ['send-at', sms, { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 60_000) }],
      ['validity', sms, { to: '+12025550142', text: 'Hi', validityMs: 24 * 3_600_000 + 1 }],
      ['from', noFrom, { to: '+12025550142', text: 'Hi' }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[sms-t712] the codes of CM.com first, then the status', async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof errorOf>, SmsErrorClass][] = [
      [errorOf(400, 101), SmsAuthenticationError],
      [errorOf(400, 103), SmsAuthenticationError],
      [errorOf(400, 102), SmsQuotaError],
      [errorOf(400, 202), SmsRejectedError],
      [errorOf(400, 203), SmsRejectedError],
      [errorOf(500, 999), SmsProviderError],
      [{ status: 400, body: { details: 'fake' } }, SmsRejectedError],
      [{ status: 401, body: '' }, SmsAuthenticationError],
      [{ status: 429, body: '' }, SmsQuotaError],
      [{ status: 502, body: '' }, SmsUnavailableError],
      [{ status: 503, body: '' }, SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    // A 200 without messages: its code, else a provider error.
    api.next.push({ status: 200, body: { details: 'x', errorCode: 102, messages: [] } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsQuotaError);
    api.next.push({ status: 200, body: { details: 'x' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t713] the code of a failed answer is the reason', async () => {
    const sms = await connected();
    api.next.push(errorOf(400, 101));
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsAuthenticationError);
    assert.equal(e.params['reason'], '101');
  });

  test('[sms-t714] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t715] no product token stops the connect', async () => {
    attachFetch();
    const noToken = SmsCm.named('no-token')
      .configure({ productToken: ' ', baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noToken.connect()),
      'leyyo.sms.cm.missing-product-token',
    );
  });
});

describe('package', () => {
  test('[sms-t716] the config and the constants', () => {
    assert.equal(SMS_CM_CONFIG, 'leyyo.sms.cm.SmsCmConfig');
    assert.equal(SMS_CM_BASE_URL, 'https://gw.messaging.cm.com');
    assert.equal(SMS_CM_MAX_PARTS, 8);
    assert.equal(typeof SmsCmConfig, 'function');
  });
});
