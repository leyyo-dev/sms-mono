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
  SMS_VERIMOR_BASE_URL,
  SMS_VERIMOR_CONFIG,
  SMS_VERIMOR_MAX_RECIPIENTS,
  SmsVerimor,
  SmsVerimorConfig,
  type SmsVerimorOptions,
} from '@leyyo/sms-verimor';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { bodyOf, errorOf, KEYS, sentOf } from './verimor-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Verimor connection to the fake, open. */
async function connected(
  extra: Partial<SmsVerimorOptions> = {},
  name = 'main',
): Promise<SmsVerimor> {
  attachFetch();
  const sms = SmsVerimor.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

/** The body of the one request a send made. */
async function sentBody(sms: SmsVerimor, message: Parameters<SmsVerimor['send']>[0]) {
  const before = api.requests().length;
  await sms.send(message);
  const requests = api.requests().slice(before);
  assert.equal(requests.length, 1);
  return bodyOf(requests[0]);
}

describe('the request', () => {
  test('[sms-t240] one campaign to every recipient, the credentials in the body', async () => {
    const before = api.requests().length;
    const sms = await connected({ isCommercial: true, iysRecipientType: 'TACIR' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    // A day ahead, on a whole second; Istanbul is UTC+3 all year.
    const sendAt = new Date(Math.floor(Date.now() / 1000) * 1000 + 24 * 3_600_000);
    const sent = await sms.send({
      to: ['+900000000000', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
      sendAt,
      validityMs: 90 * 60_000 + 1,
    });
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v2/send.json');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(bodyOf(request), {
      ...KEYS,
      source_addr: 'Velo',
      // Minutes, rounded up.
      valid_for: '1:31',
      send_at: `${new Date(sendAt.getTime() + 3 * 3_600_000).toISOString().slice(0, 19)}+03:00`,
      custom_id: 'R-1001',
      // A recipient abroad: Verimor chooses the coding.
      is_commercial: true,
      iys_recipient_type: 'TACIR',
      messages: [{ msg: 'Your bike waits at the branch.', dest: '900000000000,00447700900123' }],
    });
    assert.match(sent.messageId, /^\d+$/);
    testMatch.same(sent.accepted, ['+900000000000', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[sms-t241] the coding from the text for Turkish numbers, or the options', async () => {
    const sms = await connected({ from: undefined });
    const cases: [string, string][] = [
      ['Your bike waits.', '0'],
      ['Ödeme alindi, Ümit.', '0'],
      ['Bisikletiniz şubede sizi bekliyor.', '1'],
      ['Ваш велосипед ждёт.', '2'],
    ];
    for (const [text, datacoding] of cases) {
      const body = await sentBody(sms, { to: '+900000000000', text });
      assert.equal(body['datacoding'], datacoding, text);
      // No sender: the account's first header.
      assert.equal(body['source_addr'], undefined);
    }
    const forced = await connected({ datacoding: '2' }, 'forced');
    const body = await sentBody(forced, { to: '+447700900123', text: 'Hi', validityMs: 1000 });
    assert.equal(body['datacoding'], '2');
    assert.equal(body['valid_for'], '0:01');
  });

  test('[sms-t242] an answer as bytes or as a number is read too', async () => {
    const sms = await connected();
    api.next.push({
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from('777\n'),
    });
    assert.equal((await sms.send({ to: '+12025550142', text: 'Hi' })).messageId, '777');
    api.next.push({ status: 200, body: 778 });
    assert.equal((await sms.send({ to: '+12025550142', text: 'Hi' })).messageId, '778');
    api.next.push({ status: 200, headers: { 'content-type': 'text/plain' }, body: 'OK' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t243] refused before the call: a numeric sender, a template, too many numbers, a long validity', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_VERIMOR_MAX_RECIPIENTS + 1 },
      (_, i) => `+${String(12025550000 + i)}`,
    );
    const cases: [string, Parameters<SmsVerimor['send']>[0]][] = [
      ['from', { from: '+12025550100', to: '+12025550142', text: 'Hi' }],
      ['from', { from: '12345', to: '+12025550142', text: 'Hi' }],
      ['template', { to: '+12025550142', template: { id: 'T1' } }],
      ['to', { to: many, text: 'Hi' }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 48 * 3_600_000 + 1 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[sms-t244] the error texts of Verimor first, then the status', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [errorOf(401, 'Geçersiz kullanıcı adı/şifre'), SmsAuthenticationError],
      [errorOf(401, 'Hesabınızda izinli IP ayarları yapılmamış'), SmsAuthenticationError],
      [errorOf(400, 'INVALID_SOURCE_ADDRESS'), SmsAuthenticationError],
      [errorOf(400, 'NUMERIC_SOURCE_ADDRESS_NOT_ALLOWED'), SmsAuthenticationError],
      [errorOf(400, 'MISSING_IYS_BRAND_CODE'), SmsAuthenticationError],
      [errorOf(400, 'AHS_AUTHORIZATION_ERROR'), SmsAuthenticationError],
      [errorOf(400, 'INSUFFICIENT_CREDITS'), SmsQuotaError],
      [errorOf(429, 'Too Many Requests'), SmsQuotaError],
      [errorOf(400, 'INVALID_DESTINATION_ADDRESS'), SmsInvalidNumberError],
      [errorOf(400, 'MISSING_DESTINATION_ADDRESS'), SmsInvalidNumberError],
      [errorOf(400, 'FORBIDDEN_MESSAGE'), SmsRejectedError],
      [errorOf(400, 'MUKERRER_RAPORLAMA'), SmsRejectedError],
      [errorOf(400, 'MESSAGE_TOO_LONG'), SmsRejectedError],
      [errorOf(400, 'INVALID_PERIOD'), SmsRejectedError],
      [errorOf(400, 'SOMETHING_NEW'), SmsRejectedError],
      [errorOf(413, 'Request Entity Too Large'), SmsRejectedError],
      [errorOf(500, 'Internal Server Error'), SmsProviderError],
      [errorOf(503, 'Service Unavailable'), SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(reply.body)}: ${String(e)}`);
    }
  });

  test('[sms-t245] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t246] no credentials, or commercial messages without a recipient type, stop the connect', async () => {
    attachFetch();
    const none = SmsVerimor.named('none').configure({ username: '', password: 'p' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.verimor.missing-credentials',
    );
    const iys = SmsVerimor.named('iys')
      .configure({ ...KEYS, isCommercial: true })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(iys.connect()),
      'leyyo.sms.verimor.missing-iys-recipient-type',
    );
  });
});

describe('package', () => {
  test('[sms-t247] the config, the address and the recipient limit', () => {
    assert.equal(SMS_VERIMOR_CONFIG, 'leyyo.sms.verimor.SmsVerimorConfig');
    assert.equal(SMS_VERIMOR_BASE_URL, 'https://sms.verimor.com.tr');
    assert.equal(SMS_VERIMOR_MAX_RECIPIENTS, 50_000);
    assert.equal(typeof SmsVerimorConfig, 'function');
  });
});

describe("BTK's rule for sender ids", () => {
  test('[sms-t1016] a sender id of fewer than 3 characters, with two spaces in a row or imitating a number is refused before the call', async () => {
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

  test('[sms-t1017] the from of the options that breaks the rule stops the connect; a phone number or a short code is not checked', async () => {
    for (const [name, from] of [
      ['short', 'Ab'],
      ['spaces', 'Ve  lo'],
      ['digits', 'O85O3O5I'],
    ] as const) {
      const sms = SmsVerimor.named(name)
        .configure({ ...KEYS, from })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.verimor.wrong-sender-id',
        from,
      );
    }
    attachFetch();
    for (const [name, from] of [
      ['phone', '+12025550100'],
      ['code', '12345'],
      ['id', ' Velo '],
    ] as const) {
      const sms = SmsVerimor.named(name)
        .configure({ ...KEYS, baseUrl: api.url(), from })
        .attach();
      await sms.connect();
    }
  });
});
