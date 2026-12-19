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
  SMS_MESSENTE_BASE_URL,
  SMS_MESSENTE_CONFIG,
  SmsMessente,
  SmsMessenteConfig,
  type SmsMessenteOptions,
} from '@leyyo/sms-messente';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, sentOf } from './messente-api.ts';

const api = useFakeApi((request) => sentOf(request, api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Messente connection to the fake, open. */
async function connected(extra: Partial<SmsMessenteOptions> = {}): Promise<SmsMessente> {
  attachFetch();
  const sms = SmsMessente.configure({
    ...KEYS,
    baseUrl: api.url(),
    from: 'Velo',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t817] one omnimessage per recipient on the SMS channel, Basic of the API key; the message id per result', async () => {
    const before = api.requests().length;
    const sms = await connected({
      dlrUrl: 'https://velo.example/sms/messente',
      textStore: 'nostore',
      priority: 'high',
    });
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
    assert.equal(requests.length, 2);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, '/v1/omnimessage');
    const basic = Buffer.from(`${KEYS.username}:${KEYS.password}`).toString('base64');
    assert.equal(first.headers.authorization, `Basic ${basic}`);
    assert.equal(first.headers['correlation-id'], undefined);
    assert.match(first.headers['content-type'] ?? '', /application\/json/);
    const bodies = requests
      .map((r) => bodyOf(r))
      .sort((a, b) => String(a['to']).localeCompare(String(b['to'])));
    testMatch.same(bodies[0], {
      to: '+12025550142',
      messages: [
        {
          channel: 'sms',
          text: 'Your bike waits at the branch.',
          sender: 'Velo',
          // Minutes, rounded up.
          validity: 91,
        },
      ],
      dlr_url: 'https://velo.example/sms/messente',
      text_store: 'nostore',
      priority: 'high',
    });
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.messageId?.startsWith('00000000-')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t818] a send time as time_to_send in UTC; a phone number as sender; no sender, no validity', async () => {
    const before = api.requests().length;
    const sms = await connected({ from: '+12025550100' });
    const sendAt = new Date('2030-06-22T09:05:07.000Z');
    await sms.send({ to: '+12025550142', text: 'Hi', sendAt });
    const plain = SmsMessente.named('plain')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await plain.connect();
    await plain.send({ to: '+12025550142', text: 'Hi' });
    const [scheduled, bare] = api.requests().slice(before);
    assert.ok(scheduled !== undefined && bare !== undefined);
    testMatch.same(bodyOf(scheduled), {
      to: '+12025550142',
      messages: [{ channel: 'sms', text: 'Hi', sender: '+12025550100' }],
      time_to_send: '2030-06-22T09:05:07.000Z',
    });
    testMatch.same(bodyOf(bare), {
      to: '+12025550142',
      messages: [{ channel: 'sms', text: 'Hi' }],
    });
  });

  test('[sms-t819] a template is refused before the call', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      sms.send({ to: '+12025550142', template: { id: 'rental-ready' } }),
    );
    assert.ok(e instanceof SmsInvalidError);
    assert.equal(e.params['field'], 'template');
    assert.equal(api.requests().length, before);
  });

  test('[sms-t820] an invalid recipient is a refused result with its code; the others are sent', async () => {
    const sms = await connected();
    api.next.push(errorOf(400, '105', 'payload[to]'));
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: '105' },
    );
  });
});

describe('errors', () => {
  test('[sms-t821] the codes of Messente first, refined by their source, then the status', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [errorOf(401, '103'), SmsAuthenticationError],
      [errorOf(403, '102'), SmsAuthenticationError],
      [errorOf(400, '105', 'payload[sms][sender]'), SmsAuthenticationError],
      [errorOf(400, '105', 'payload[to]'), SmsInvalidNumberError],
      [errorOf(400, '105', null, 'Insufficient credit'), SmsQuotaError],
      [errorOf(400, '105', 'payload[sms][text]'), SmsRejectedError],
      [errorOf(400, '106', 'payload[messages]'), SmsRejectedError],
      [errorOf(404, '101'), SmsProviderError],
      [errorOf(405, '107'), SmsProviderError],
      [errorOf(500, '104'), SmsProviderError],
      [{ status: 400, body: { message: 'fake' } }, SmsRejectedError],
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
    // A 201 without the id of the SMS.
    api.next.push({ status: 201, body: { messages: [], to: '+12025550142' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t822] the code of a failed answer is the reason', async () => {
    const sms = await connected();
    api.next.push(errorOf(401, '103'));
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsAuthenticationError);
    assert.equal(e.params['reason'], '103');
  });

  test('[sms-t823] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t824] no username, no password or a wrong option stops the connect', async () => {
    attachFetch();
    const cases: [string, Partial<SmsMessenteOptions>, string][] = [
      ['user', { username: ' ' }, 'leyyo.sms.messente.missing-credentials'],
      ['password', { password: '' }, 'leyyo.sms.messente.missing-credentials'],
      ['store', { textStore: 'md5' }, 'leyyo.sms.messente.wrong-option'],
      ['priority', { priority: 'urgent' }, 'leyyo.sms.messente.wrong-option'],
    ];
    for (const [name, extra, code] of cases) {
      const sms = SmsMessente.named(name)
        .configure({ ...KEYS, baseUrl: api.url(), ...extra })
        .attach();
      assert.equal(await testTool.rejectionCodeOf(sms.connect()), code);
    }
  });
});

describe('package', () => {
  test('[sms-t825] the config and the default address', () => {
    assert.equal(SMS_MESSENTE_CONFIG, 'leyyo.sms.messente.SmsMessenteConfig');
    assert.equal(SMS_MESSENTE_BASE_URL, 'https://api.messente.com');
    assert.equal(typeof SmsMessenteConfig, 'function');
  });
});
