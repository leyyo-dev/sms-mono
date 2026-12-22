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
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
} from '@leyyo/sms';
import {
  SMS_MUTLUCELL_BASE_URL,
  SMS_MUTLUCELL_CONFIG,
  SmsMutlucell,
  SmsMutlucellConfig,
  type SmsMutlucellOptions,
} from '@leyyo/sms-mutlucell';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { balanceOf, KEYS, RECIPIENTS, sentOf, textOf } from './mutlucell-api.ts';

const api = useFakeApi((request) =>
  request.path.endsWith('/gtcrdtex') ? balanceOf() : sentOf(api.delivered),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

const [first, second] = RECIPIENTS;

/** A Mutlucell connection to the fake, open. */
async function connected(
  extra: Partial<SmsMutlucellOptions> = {},
  name = 'main',
): Promise<SmsMutlucell> {
  attachFetch();
  const sms = SmsMutlucell.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

/** The XML of the one request a send made. */
async function sentXml(
  sms: SmsMutlucell,
  message: Parameters<SmsMutlucell['send']>[0],
): Promise<string> {
  const before = api.requests().length;
  await sms.send(message);
  const requests = api.requests().slice(before);
  assert.equal(requests.length, 1);
  return requests[0]?.text ?? '';
}

/** A time as the gateway takes it, on the wall clock of Istanbul (UTC+3 all year). */
function istanbul(t: number): string {
  const shown = new Date(t + 3 * 3_600_000).toISOString();
  return `${shown.slice(0, 10)} ${shown.slice(11, 16)}`;
}

describe('the request', () => {
  test('[sms-t170] one package to every recipient, the credentials as attributes', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [first, second],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const [request] = api.requests().slice(before);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/smsgw-ws/sndblkex');
    assert.equal(request.headers['content-type'], 'text/xml; charset=UTF-8');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(
      request.text,
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<smspack ka="velo" pwd="velo-secret" org="Velo">' +
        '<mesaj><metin>Your bike waits at the branch.</metin>' +
        '<nums>900000000001,900000000002</nums></mesaj></smspack>',
    );
    assert.match(sent.messageId, /^\d+$/);
    testMatch.same(sent.accepted, [first, second]);
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[sms-t171] escapes the text and the credentials; the times, the charset, İYS', async () => {
    const sms = await connected({
      password: `p&"<'>`,
      from: undefined,
      iysBrandCode: '123456',
      iysRecipientType: 'TACIR',
    });
    const minute = Math.floor(Date.now() / 60_000) * 60_000 + 24 * 3_600_000;
    const xml = await sentXml(sms, {
      to: first,
      text: `Fish & chips <"today"> at Ali's\nşube`,
      sendAt: new Date(minute + 10_000),
      validityMs: 30 * 60_000,
    });
    assert.equal(
      xml,
      '<?xml version="1.0" encoding="UTF-8"?>' +
        `<smspack ka="velo" pwd="p&amp;&quot;&lt;&apos;&gt;" charset="turkish"` +
        ` tarih="${istanbul(minute + 60_000)}" bitis="${istanbul(minute + 31 * 60_000)}"` +
        ' brandCode="123456_TACIR">' +
        '<mesaj><metin>Fish &amp; chips &lt;&quot;today&quot;&gt; at Ali&apos;s\nşube</metin>' +
        '<nums>900000000001</nums></mesaj></smspack>',
    );
  });

  test('[sms-t172] the charset from the text, or the options', async () => {
    const sms = await connected();
    const cases: [string, string | undefined][] = [
      ['Ödeme alindi, Ümit.', undefined],
      ['Bisikletiniz şubede.', 'turkish'],
      ['Ваш велосипед ждёт.', 'unicode'],
    ];
    for (const [text, charset] of cases) {
      const xml = await sentXml(sms, { to: first, text });
      assert.equal(/charset="([a-z]+)"/.exec(xml)?.[1], charset, text);
    }
    const forced = await connected({ charset: 'unicode' }, 'forced');
    assert.match(await sentXml(forced, { to: first, text: 'Hi' }), / charset="unicode"/);
  });

  test('[sms-t173] refused before the call: a sender of another kind, a template, a number abroad, a control character', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsMutlucell['send']>[0]][] = [
      ['from', { from: '+12025550100', to: first, text: 'Hi' }],
      ['from', { from: '12345', to: first, text: 'Hi' }],
      ['template', { to: first, template: { id: 'T1' } }],
      ['to', { to: [first, '+12025550142'], text: 'Hi' }],
      ['text', { to: first, text: 'Hi\u0007' }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t174] ping reads the credits', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.path, '/smsgw-ws/gtcrdtex');
    assert.equal(
      request.text,
      '<?xml version="1.0" encoding="UTF-8"?><smskredi ka="velo" pwd="velo-secret"/>',
    );
    api.next.push(textOf('23'));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
  });
});

describe('errors', () => {
  test('[sms-t175] the codes of the gateway, in a 200 or with an error status', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['20', SmsRejectedError],
      ['21', SmsAuthenticationError],
      ['22', SmsQuotaError],
      ['23', SmsAuthenticationError],
      ['24', SmsQuotaError],
      ['25', SmsUnavailableError],
      ['30', SmsAuthenticationError],
      ['34', SmsAuthenticationError],
      ['99', SmsProviderError],
      ['<html>oops</html>', SmsProviderError],
    ];
    for (const [answer, cls] of cases) {
      api.next.push(textOf(answer));
      const e = await testTool.rejectionOf(sms.send({ to: first, text: 'Hi' }));
      assert.ok(e instanceof cls, `${answer}: ${String(e)}`);
    }
    api.next.push(textOf('23', 401));
    await assert.rejects(sms.send({ to: first, text: 'Hi' }), SmsAuthenticationError);
    api.next.push(textOf('Service Unavailable', 503));
    await assert.rejects(sms.send({ to: first, text: 'Hi' }), SmsUnavailableError);
    api.next.push({ status: 200, body: Buffer.from('$777#2.0') });
    assert.equal((await sms.send({ to: first, text: 'Hi' })).messageId, '777');
  });

  test('[sms-t176] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: first, text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t177] no credentials, or a control character in them, stop the connect', async () => {
    attachFetch();
    const none = SmsMutlucell.named('none').configure({ username: 'velo', password: '' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.mutlucell.missing-credentials',
    );
    const wrong = SmsMutlucell.named('wrong')
      .configure({ username: 'velo', password: 'a\u0000b' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(wrong.connect()),
      'leyyo.sms.mutlucell.wrong-option',
    );
  });
});

describe('package', () => {
  test('[sms-t178] the config and the address', () => {
    assert.equal(SMS_MUTLUCELL_CONFIG, 'leyyo.sms.mutlucell.SmsMutlucellConfig');
    assert.equal(SMS_MUTLUCELL_BASE_URL, 'https://smsgw.mutlucell.com');
    assert.equal(typeof SmsMutlucellConfig, 'function');
  });
});

describe("BTK's rule for sender ids", () => {
  test('[sms-t1010] a sender id of fewer than 3 characters, with two spaces in a row or imitating a number is refused before the call', async () => {
    const sms = await connected();
    const before = api.requests().length;
    for (const from of ['Ab', 'Ve  lo', 'O85O3O5I', '0850 I23']) {
      const e = await testTool.rejectionOf(sms.send({ from, to: first, text: 'Hi' }));
      assert.ok(e instanceof SmsInvalidError, `${from}: ${String(e)}`);
      assert.equal(e.params['field'], 'from');
    }
    assert.equal(api.requests().length, before);
    // Letters that imitate no number pass: `O` and `I` in a name.
    for (const from of ['Abc', 'OTO KIOSK 1', 'IO Velo 10']) {
      await sms.send({ from, to: first, text: 'Hi' });
    }
    assert.ok(api.requests().length > before);
  });

  test('[sms-t1011] the from of the options that breaks the rule stops the connect; a phone number or a short code is not checked', async () => {
    for (const [name, from] of [
      ['short', 'Ab'],
      ['spaces', 'Ve  lo'],
      ['digits', 'O85O3O5I'],
    ] as const) {
      const sms = SmsMutlucell.named(name)
        .configure({ ...KEYS, from })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.mutlucell.wrong-sender-id',
        from,
      );
    }
    attachFetch();
    for (const [name, from] of [
      ['phone', '+12025550100'],
      ['code', '12345'],
      ['id', ' Velo '],
    ] as const) {
      const sms = SmsMutlucell.named(name)
        .configure({ ...KEYS, baseUrl: api.url(), from })
        .attach();
      await sms.connect();
    }
  });
});
