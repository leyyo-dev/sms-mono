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
  SMS_ILETIMERKEZI_BASE_URL,
  SMS_ILETIMERKEZI_CONFIG,
  SMS_ILETIMERKEZI_MAX_RECIPIENTS,
  SmsIletimerkezi,
  SmsIletimerkeziConfig,
  type SmsIletimerkeziOptions,
} from '@leyyo/sms-iletimerkezi';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf, bodyOf, errorOf, KEYS } from './iletimerkezi-api.ts';

const api = useFakeApi((request) => answerOf(request, api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** An iletiMerkezi connection to the fake, open. */
async function connected(
  extra: Partial<SmsIletimerkeziOptions> = {},
  name = 'main',
): Promise<SmsIletimerkezi> {
  attachFetch();
  const sms = SmsIletimerkezi.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t139] one order to every recipient, the key and hash in the body', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+447700900123', '+12025550142'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v1/send-sms/json');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(bodyOf(request), {
      request: {
        authentication: { key: KEYS.apiKey, hash: KEYS.apiHash },
        order: {
          sender: 'Velo',
          iys: '0',
          message: {
            text: 'Your bike waits at the branch.',
            receipents: { number: ['+447700900123', '+12025550142'] },
          },
        },
      },
    });
    assert.match(sent.messageId, /^\d+$/);
    testMatch.same(sent.accepted, ['+447700900123', '+12025550142']);
    // The base's count of parts.
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[sms-t140] a Turkish number as 90 and ten digits; İYS and the send time', async () => {
    const sms = await connected({ isCommercial: true, iysList: 'TACIR' });
    const before = api.requests().length;
    // On a whole minute plus 10 seconds: rounded up to the next minute; Istanbul is UTC+3.
    const minute = Math.floor(Date.now() / 60_000) * 60_000 + 24 * 3_600_000;
    await sms.send({ to: '+900000000000', text: 'Hi', sendAt: new Date(minute + 10_000) });
    const shown = new Date(minute + 60_000 + 3 * 3_600_000).toISOString();
    const expected = `${shown.slice(8, 10)}/${shown.slice(5, 7)}/${shown.slice(0, 4)} ${shown.slice(11, 16)}`;
    const order = (bodyOf(api.requests().slice(before)[0])['request'] as Record<string, unknown>)[
      'order'
    ];
    assert.equal(api.requests().length, before + 1);
    testMatch.same(order, {
      sender: 'Velo',
      iys: '1',
      iysList: 'TACIR',
      sendDateTime: expected,
      message: { text: 'Hi', receipents: { number: ['900000000000'] } },
    });
  });

  test('[sms-t141] refused before the call: the sender, a template, a validity, too many numbers', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_ILETIMERKEZI_MAX_RECIPIENTS + 1 },
      (_, i) => `+${String(12025550000 + i)}`,
    );
    const cases: [string, Parameters<SmsIletimerkezi['send']>[0]][] = [
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['from', { from: '+12025550100', to: '+12025550142', text: 'Hi' }],
      ['from', { from: '12345', to: '+12025550142', text: 'Hi' }],
      ['template', { from: 'Velo', to: '+12025550142', template: { id: 'T1' } }],
      ['validity', { from: 'Velo', to: '+12025550142', text: 'Hi', validityMs: 60_000 }],
      ['to', { from: 'Velo', to: many, text: 'Hi' }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t142] ping reads the balance', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.path, '/v1/get-balance/json');
    testMatch.same(bodyOf(request), {
      request: { authentication: { key: KEYS.apiKey, hash: KEYS.apiHash } },
    });
    api.next.push(errorOf(401));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('errors', () => {
  test('[sms-t143] the status codes of iletiMerkezi, as HTTP statuses or in a 200', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [400, SmsRejectedError],
      [401, SmsAuthenticationError],
      [402, SmsQuotaError],
      [450, SmsAuthenticationError],
      [451, SmsRejectedError],
      [452, SmsInvalidNumberError],
      [453, SmsRejectedError],
      [454, SmsRejectedError],
      [457, SmsRejectedError],
      [460, SmsAuthenticationError],
      [466, SmsInvalidNumberError],
      [467, SmsAuthenticationError],
      [468, SmsAuthenticationError],
      [469, SmsAuthenticationError],
      [470, SmsAuthenticationError],
      [499, SmsRejectedError],
      [503, SmsUnavailableError],
      [500, SmsProviderError],
    ];
    for (const [code, cls] of cases) {
      api.next.push(errorOf(code));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(code)}: ${String(e)}`);
    }
    for (const [code, cls] of cases.filter(([c]) => c !== 499 && c !== 500)) {
      api.next.push(errorOf(code, 200));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `200 with ${String(code)}: ${String(e)}`);
    }
    api.next.push(errorOf(499, 200));
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
    api.next.push({ status: 200, body: { response: { status: { code: 200 } } } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t144] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t145] no key or hash, or commercial messages without a list, stop the connect', async () => {
    attachFetch();
    const none = SmsIletimerkezi.named('none').configure({ apiKey: 'k', apiHash: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.iletimerkezi.missing-credentials',
    );
    const iys = SmsIletimerkezi.named('iys')
      .configure({ ...KEYS, isCommercial: true })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(iys.connect()),
      'leyyo.sms.iletimerkezi.missing-iys-list',
    );
  });
});

describe('package', () => {
  test('[sms-t146] the config, the address and the recipient limit', () => {
    assert.equal(SMS_ILETIMERKEZI_CONFIG, 'leyyo.sms.iletimerkezi.SmsIletimerkeziConfig');
    assert.equal(SMS_ILETIMERKEZI_BASE_URL, 'https://api.iletimerkezi.com');
    assert.equal(SMS_ILETIMERKEZI_MAX_RECIPIENTS, 50_000);
    assert.equal(typeof SmsIletimerkeziConfig, 'function');
  });
});

describe("BTK's rule for sender ids", () => {
  test('[sms-t1014] a sender id of fewer than 3 characters, with two spaces in a row or imitating a number is refused before the call', async () => {
    const sms = await connected();
    const before = api.requests().length;
    for (const from of ['Ab', 'Ve  lo', 'O85O3O5I', '0850 I23']) {
      const e = await testTool.rejectionOf(sms.send({ from, to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof SmsInvalidError, `${from}: ${String(e)}`);
      assert.equal(e.params['field'], 'from');
    }
    assert.equal(api.requests().length, before);
    // Letters that imitate no number pass: `O` and `I` in a name.
    for (const from of ['Abc', 'OTO KIOSK 1', 'IO Velo 10']) {
      await sms.send({ from, to: '+12025550142', text: 'Hi' });
    }
    assert.ok(api.requests().length > before);
  });

  test('[sms-t1015] the from of the options that breaks the rule stops the connect; a phone number or a short code is not checked', async () => {
    for (const [name, from] of [
      ['short', 'Ab'],
      ['spaces', 'Ve  lo'],
      ['digits', 'O85O3O5I'],
    ] as const) {
      const sms = SmsIletimerkezi.named(name)
        .configure({ ...KEYS, from })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.iletimerkezi.wrong-sender-id',
        from,
      );
    }
    attachFetch();
    for (const [name, from] of [
      ['phone', '+12025550100'],
      ['code', '12345'],
      ['id', ' Velo '],
    ] as const) {
      const sms = SmsIletimerkezi.named(name)
        .configure({ ...KEYS, baseUrl: api.url(), from })
        .attach();
      await sms.connect();
    }
  });
});
