import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { inspect } from 'node:util';
import { provider } from '@leyyo/core';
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
  SMS_FIRETEXT_BASE_URL,
  SMS_FIRETEXT_CONFIG,
  SMS_FIRETEXT_MAX_TEXT,
  SmsFiretext,
  SmsFiretextConfig,
  type SmsFiretextOptions,
} from '@leyyo/sms-firetext';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, formOf, KEYS, sentOf } from './firetext-api.ts';

/** The numbers the fake refuses or fails, whatever the order the calls come in. */
const byNumber = new Map<string, Exclude<FakeAnswer, 'hang'>>();

const api = useFakeApi((request) =>
  request.path === '/credit'
    ? answerOf(0, 'Successful Request', 1652)
    : (byNumber.get(formOf(request)['to'] ?? '') ?? sentOf(api.delivered)),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
});

/** A FireText connection to the fake, open. */
async function connected(extra: Partial<SmsFiretextOptions> = {}): Promise<SmsFiretext> {
  attachFetch();
  const sms = SmsFiretext.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t1182] one form per recipient, the key in the body, a reference of its own as the message id', async () => {
    const before = api.requests().length;
    const sms = await connected({
      subaccount: 'rental',
      receiptUrl: 'https://velo.example/sms/firetext?secret=k',
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits & rests.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.path, '/sendsms');
      assert.equal(request.url.includes(KEYS.apiKey), false);
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.equal(request.headers['baggage'], undefined);
      assert.ok(
        String(request.headers['content-type']).startsWith('application/x-www-form-urlencoded'),
      );
    }
    const forms = new Map(requests.map((r) => [formOf(r)['to'], formOf(r)]));
    for (const result of sent.results) {
      const form = forms.get(result.to.slice(1));
      assert.match(result.messageId ?? '', /^[0-9a-f]{32}$/);
      testMatch.same(form, {
        apiKey: KEYS.apiKey,
        to: result.to.slice(1),
        from: 'Velo',
        message: 'Your bike waits & rests.',
        unicode: '0',
        reference: result.messageId,
        receipt: 'https://velo.example/sms/firetext?secret=k',
        subaccount: 'rental',
      });
    }
    assert.notEqual(sent.results[0]?.messageId, sent.results[1]?.messageId);
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
  });

  test('[sms-t1183] a UCS-2 text sets unicode, a stored template goes by its id, a UK number is a sender from its 0', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: '+447700900123', text: 'Bisikletiniz şubede 🚲', from: '+447700900456' });
    await sms.send({ to: '+447700900123', template: { id: 'rental-ready' }, from: '60300' });
    const [text, template] = api.requests().slice(before).map(formOf);
    assert.equal(text?.['message'], 'Bisikletiniz şubede 🚲');
    assert.equal(text['unicode'], '1');
    assert.equal(text['from'], '07700900456');
    assert.equal(template?.['template'], 'rental-ready');
    assert.equal(template['message'], undefined);
    assert.equal(template['unicode'], '2');
    assert.equal(template['from'], '60300');
  });

  test('[sms-t1184] refused before the call: template values, a long text, a sender, a send time, a validity', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const to = '+447700900123';
    const cases: [string, Parameters<SmsFiretext['send']>[0]][] = [
      ['template', { to, template: { id: 'rental-ready', data: { branch: 'Kew' } } }],
      ['text', { to, text: 'a'.repeat(SMS_FIRETEXT_MAX_TEXT + 1) }],
      // An extension character takes two places.
      ['text', { to, text: '€'.repeat(SMS_FIRETEXT_MAX_TEXT / 2 + 1) }],
      ['from', { to, text: 'Hi', from: 'Ve' }],
      ['from', { to, text: 'Hi', from: 'Velo Bikes' }],
      // More than 11 digits.
      ['from', { to, text: 'Hi', from: '+905550000001' }],
      ['send-at', { to, text: 'Hi', sendAt: new Date(Date.now() + 86_400_000) }],
      ['validity', { to, text: 'Hi', validityMs: 60 * 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ to, text: 'a'.repeat(SMS_FIRETEXT_MAX_TEXT) });
    assert.equal(api.requests().length, before + 1);
    // FireText needs a sender.
    const bare = SmsFiretext.named('bare')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await bare.connect();
    const e = await testTool.rejectionOf(bare.send({ to, text: 'Hi' }));
    assert.ok(e instanceof SmsInvalidError);
    assert.equal(e.params['field'], 'from');
  });
});

describe('errors', () => {
  test('[sms-t1185] the status of the answer first (also in a 200), then the HTTP status; no key in an error', async () => {
    const sms = await connected();
    const cases: [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string | undefined][] = [
      [answerOf(1), SmsAuthenticationError, 'firetext-1'],
      [answerOf(2), SmsInvalidNumberError, 'firetext-2'],
      [answerOf(3), SmsRejectedError, 'firetext-3'],
      [answerOf(4), SmsRejectedError, 'firetext-4'],
      [answerOf(5), SmsRejectedError, 'firetext-5'],
      [answerOf(6), SmsRejectedError, 'firetext-6'],
      [answerOf(7), SmsQuotaError, 'firetext-7'],
      [answerOf(8), SmsRejectedError, 'firetext-8'],
      [answerOf(9), SmsAuthenticationError, 'firetext-9'],
      [answerOf(12), SmsRejectedError, 'firetext-12'],
      [answerOf(42), SmsProviderError, 'firetext-42'],
      [answerOf(7, 'Insufficient credit', 0, 400), SmsQuotaError, 'firetext-7'],
      // A success code under an error status is no success.
      [answerOf(0, 'fake', 0, 500), SmsProviderError, undefined],
      [{ status: 200, body: '<html>Maintenance</html>' }, SmsProviderError, undefined],
      [{ status: 200 }, SmsProviderError, undefined],
      [{ status: 403, body: 'Forbidden' }, SmsAuthenticationError, undefined],
      [{ status: 429, body: 'Too Many Requests' }, SmsQuotaError, undefined],
      [{ status: 502, body: 'Bad Gateway' }, SmsUnavailableError, undefined],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError, undefined],
    ];
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+447700900123', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason);
      assert.equal(inspect(e, { depth: 20, showHidden: true }).includes(KEYS.apiKey), false);
    }
  });

  test('[sms-t1186] a refused number is a refused result; an error in the middle tells who got the message', async () => {
    const sms = await connected();
    byNumber.set('447700900456', answerOf(2, 'Destination number(s) error'));
    const to = ['+447700900123', '+447700900456', '+447700900789'];
    const sent = await sms.send({ to, text: 'Hi' });
    testMatch.same(sent.accepted, ['+447700900123', '+447700900789']);
    testMatch.same(sent.refused, ['+447700900456']);
    assert.equal(sent.results[1]?.reason, 'firetext-2');
    // A 5xx may have sent it; no credit surely did not.
    const outcomes: [Exclude<FakeAnswer, 'hang'>, string][] = [
      [{ status: 500, body: 'Internal Server Error' }, 'unknown'],
      [answerOf(42), 'unknown'],
      [answerOf(7, 'Insufficient credit'), 'unsent'],
    ];
    for (const [reply, outcome] of outcomes) {
      byNumber.set('447700900456', reply);
      const e = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError || e instanceof SmsQuotaError, String(e));
      const recipients = e.sensitive['recipients'] as Record<string, readonly string[]>;
      testMatch.same(recipients[outcome], ['+447700900456']);
      testMatch.same(recipients['accepted'], ['+447700900123', '+447700900789']);
    }
  });

  test('[sms-t1187] a server nothing listens on fails the send as unavailable; no API key stops the connect', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+447700900123', text: 'Hi' }), SmsUnavailableError);
    const none = SmsFiretext.named('no-key').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.firetext.missing-credentials',
    );
  });

  test('[sms-t1188] ping reads the credit with the key in the body; a refused key or sub-account fails it', async () => {
    const sms = await connected({ subaccount: 'rental' });
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/credit');
    testMatch.same(formOf(request), { apiKey: KEYS.apiKey, subaccount: 'rental' });
    for (const code of [1, 2]) {
      api.next.push(answerOf(code));
      await assert.rejects(sms.ping(), SmsAuthenticationError);
    }
    api.next.push({ status: 200, body: '<html></html>' });
    await assert.rejects(sms.ping(), SmsProviderError);
  });
});

describe('package', () => {
  test('[sms-t1193] the config, the address and the limit', () => {
    assert.equal(SMS_FIRETEXT_CONFIG, 'leyyo.sms.firetext.SmsFiretextConfig');
    assert.equal(typeof SmsFiretextConfig, 'function');
    assert.equal(SMS_FIRETEXT_BASE_URL, 'https://www.firetext.co.uk/api');
    assert.equal(SMS_FIRETEXT_MAX_TEXT, 612);
  });
});
