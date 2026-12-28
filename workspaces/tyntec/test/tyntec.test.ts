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
  SMS_TYNTEC_BASE_URL,
  SMS_TYNTEC_CONFIG,
  SmsTyntec,
  SmsTyntecConfig,
  type SmsTyntecOptions,
} from '@leyyo/sms-tyntec';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, KEYS, problemOf, sentOf } from './tyntec-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A tyntec connection to the fake, open. */
async function connected(extra: Partial<SmsTyntecOptions> = {}): Promise<SmsTyntec> {
  attachFetch();
  const sms = SmsTyntec.configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra }).attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t972] one JSON body per recipient, the key in apikey; the request id per result', async () => {
    const before = api.requests().length;
    const sms = await connected({ callbackUrl: 'https://velo.example/sms/tyntec?secret=k' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, '/messaging/v1/sms');
    assert.equal(first.headers['apikey'], KEYS.apiKey);
    assert.equal(first.headers.authorization, undefined);
    assert.equal(first.headers['correlation-id'], undefined);
    const bodies = requests
      .map((r) => bodyOf(r))
      .sort((a, b) => String(a['to']).localeCompare(String(b['to'])));
    const common = {
      from: 'Velo',
      message: 'Your bike waits at the branch.',
      encoding: 'GSM7',
      reference: 'R-1001',
      callbackUrl: 'https://velo.example/sms/tyntec?secret=k',
      callbackMethod: 'POST',
    };
    testMatch.same(bodies, [
      { to: '+12025550142', ...common },
      { to: '+447700900123', ...common },
    ]);
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.messageId?.startsWith('e74db8d4') && r.segments === 1));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t973] a UCS-2 text goes as UNICODE, the time to send at, the validity in minutes, a number sender with its plus', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({
      from: '+447700900100',
      to: '+12025550142',
      text: 'Bisikletiniz şubede sizi bekliyor 🚲',
      sendAt: new Date('2099-06-01T08:30:15.250Z'),
      validityMs: 90_500,
    });
    testMatch.same(bodyOf(api.requests()[before] ?? assert.fail('no request')), {
      to: '+12025550142',
      from: '+447700900100',
      message: 'Bisikletiniz şubede sizi bekliyor 🚲',
      encoding: 'UNICODE',
      sendDateTime: '2099-06-01T08:30:16+00:00',
      validity: '2',
    });
  });

  test('[sms-t974] a text of more than 4 parts raises partLimit to its parts; up to 4 sends none', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: '+12025550142', text: 'a'.repeat(700) });
    await sms.send({ to: '+12025550142', text: 'a'.repeat(600) });
    const [long, short] = api.requests().slice(before);
    assert.equal(bodyOf(long ?? assert.fail('no request'))['partLimit'], 5);
    assert.equal(bodyOf(short ?? assert.fail('no request'))['partLimit'], undefined);
  });

  test('[sms-t975] refused before the call: a template, no sender', async () => {
    const sms = await connected();
    const none = SmsTyntec.named('no-from')
      .configure({ ...KEYS, baseUrl: api.url() })
      .attach();
    await none.connect();
    const before = api.requests().length;
    const cases: [string, SmsTyntec, Parameters<SmsTyntec['send']>[0]][] = [
      ['template', sms, { to: '+12025550142', template: { id: 'rental' } }],
      ['from', none, { to: '+12025550142', text: 'Hi' }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t976] a recipient tyntec refuses is a refused result with its problem type; the others are sent', async () => {
    const sms = await connected();
    api.next.push(problemOf(400, 'The given data were not parsable.', 'DataNotParseable'));
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'tyntec-DataNotParseable' },
    );
  });
});

describe('errors', () => {
  test('[sms-t977] the problem type of tyntec first, then the status', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [problemOf(500, 'Not parsable', 'DataNotParseable'), SmsRejectedError],
      [problemOf(401, 'Unauthorized'), SmsAuthenticationError],
      [problemOf(403, 'Forbidden'), SmsAuthenticationError],
      [problemOf(400, 'Invalid request', 'SomethingNew'), SmsRejectedError],
      [problemOf(404, 'Not Found'), SmsRejectedError],
      [problemOf(429, 'Too Many Requests'), SmsQuotaError],
      [problemOf(500, 'Something went wrong. :-('), SmsProviderError],
      [problemOf(502, 'Bad Gateway'), SmsUnavailableError],
      [problemOf(503, 'Service Unavailable'), SmsUnavailableError],
      [problemOf(504, 'Gateway Timeout'), SmsTimeoutError],
      [{ status: 200, body: { status: 'ACCEPTED' } }, SmsProviderError],
    ];
    for (const [answer, cls] of cases) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${String(e)}`);
    }
  });

  test('[sms-t978] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t979] no API key stops the connect', async () => {
    attachFetch();
    const none = SmsTyntec.named('none').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.tyntec.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t980] the config and the default address', () => {
    assert.equal(SMS_TYNTEC_CONFIG, 'leyyo.sms.tyntec.SmsTyntecConfig');
    assert.equal(SMS_TYNTEC_BASE_URL, 'https://api.tyntec.com');
    assert.equal(typeof SmsTyntecConfig, 'function');
  });
});
