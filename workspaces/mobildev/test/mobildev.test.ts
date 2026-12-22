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
  SMS_MOBILDEV_BASE_URL,
  SMS_MOBILDEV_CONFIG,
  SMS_MOBILDEV_TEST_URL,
  SmsMobildev,
  SmsMobildevConfig,
  type SmsMobildevOptions,
} from '@leyyo/sms-mobildev';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { balanceOf, KEYS, RECIPIENTS, sentOf, textOf } from './mobildev-api.ts';

const api = useFakeApi((request) =>
  request.text.startsWith('<MainReportRoot>') ? balanceOf() : sentOf(api.delivered),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

const [first, second] = RECIPIENTS;

/** A Mobildev connection to the fake, open. */
async function connected(
  extra: Partial<SmsMobildevOptions> = {},
  name = 'main',
): Promise<SmsMobildev> {
  attachFetch();
  const sms = SmsMobildev.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

/** The XML of the one request a send made. */
async function sentXml(
  sms: SmsMobildev,
  message: Parameters<SmsMobildev['send']>[0],
): Promise<string> {
  const before = api.requests().length;
  await sms.send(message);
  const requests = api.requests().slice(before);
  assert.equal(requests.length, 1);
  return requests[0]?.text ?? '';
}

/** A time as the API takes it, `ddMMyyyyHHmm` on the wall clock of Istanbul (UTC+3 all year). */
function istanbul(t: number): string {
  const shown = new Date(t + 3 * 3_600_000).toISOString();
  return `${shown.slice(8, 10)}${shown.slice(5, 7)}${shown.slice(0, 4)}${shown.slice(11, 13)}${shown.slice(14, 16)}`;
}

/** The value of an element of an XML request. */
function elementOf(xml: string, name: string): string | undefined {
  return new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
}

describe('the request', () => {
  test('[sms-t159] one request per recipient, the credentials as elements', async () => {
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
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/');
    assert.equal(request.headers['content-type'], 'application/xml; charset=utf-8');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    const xmls = requests.map((r) => r.text).sort();
    testMatch.same(
      xmls,
      [first, second].map(
        (to) =>
          '<MainmsgBody><UserName>velo</UserName><PassWord>velo-secret</PassWord>' +
          '<Action>0</Action><Mesgbody>Your bike waits at the branch.</Mesgbody>' +
          `<Numbers>${to.slice(1)}</Numbers><AccountId></AccountId>` +
          '<Originator>Velo</Originator><Blacklist>1</Blacklist><SDate></SDate><EDate></EDate>' +
          '<Encoding>0</Encoding><MessageType>N</MessageType><RecipientType></RecipientType>' +
          '</MainmsgBody>',
      ),
    );
    testMatch.same(sent.accepted, [first, second]);
    // An id per recipient; the message's is the first one's.
    const ids = sent.results.map((r) => r.messageId);
    assert.ok(ids.every((id) => id !== undefined && /^\d+$/.test(id)));
    assert.notEqual(ids[0], ids[1]);
    assert.equal(sent.messageId, ids[0]);
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[sms-t160] escapes the text and the credentials; the times, İYS', async () => {
    const sms = await connected({
      password: `p&"<'>`,
      from: undefined,
      isCommercial: true,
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
      '<MainmsgBody><UserName>velo</UserName><PassWord>p&amp;&quot;&lt;&apos;&gt;</PassWord>' +
        '<Action>0</Action>' +
        '<Mesgbody>Fish &amp; chips &lt;&quot;today&quot;&gt; at Ali&apos;s\nşube</Mesgbody>' +
        '<Numbers>900000000001</Numbers><AccountId></AccountId><Originator></Originator>' +
        `<Blacklist>1</Blacklist><SDate>${istanbul(minute + 60_000)}</SDate>` +
        `<EDate>${istanbul(minute + 31 * 60_000)}</EDate><Encoding>1</Encoding>` +
        '<MessageType>C</MessageType><RecipientType>T</RecipientType></MainmsgBody>',
    );
    const individuals = await connected(
      { isCommercial: true, iysRecipientType: 'BIREYSEL' },
      'individuals',
    );
    assert.equal(
      elementOf(await sentXml(individuals, { to: first, text: 'Hi' }), 'RecipientType'),
      'B',
    );
  });

  test('[sms-t161] the encoding from the text, or the options', async () => {
    const sms = await connected();
    const cases: [string, string][] = [
      ['Ödeme alindi, Ümit.', '0'],
      ['Bisikletiniz şubede.', '1'],
      ['Ваш велосипед ждёт.', '1'],
    ];
    for (const [text, encoding] of cases) {
      assert.equal(elementOf(await sentXml(sms, { to: first, text }), 'Encoding'), encoding, text);
    }
    const forced = await connected({ encoding: '1' }, 'forced');
    assert.equal(elementOf(await sentXml(forced, { to: first, text: 'Hi' }), 'Encoding'), '1');
  });

  test('[sms-t162] refused before the call: a sender of another kind, a template, a number abroad, a control character', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsMobildev['send']>[0]][] = [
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

  test('[sms-t163] ping reads the credits', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(
      request?.text,
      '<MainReportRoot><UserName>velo</UserName><PassWord>velo-secret</PassWord>' +
        '<Action>4</Action></MainReportRoot>',
    );
    // Credits without an originator; a two-digit answer alone is a code.
    api.next.push(textOf('9998'));
    await sms.ping();
    api.next.push(textOf('25'));
    await assert.rejects(sms.ping(), SmsProviderError);
    api.next.push(textOf('01'));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    api.next.push(textOf('<html>oops</html>'));
    await assert.rejects(sms.ping(), SmsProviderError);
  });

  test('[sms-t164] a refused number is a refused result; the others are sent', async () => {
    const sms = await connected();
    const before = api.requests().length;
    // One request answers 400, the other an id.
    api.next.push(textOf('Bad Request', 400));
    const sent = await sms.send({ to: [first, second], text: 'Hi' });
    assert.equal(api.requests().length - before, 2);
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    assert.equal(sent.results.find((r) => !r.isAccepted)?.reason, 'SmsRejectedError');
  });
});

describe('errors', () => {
  test('[sms-t165] the codes of the API, in a 200 or with an error status', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['01', SmsAuthenticationError],
      ['02', SmsQuotaError],
      ['06', SmsAuthenticationError],
      ['10', SmsUnavailableError],
      ['11', SmsProviderError],
      ['99', SmsProviderError],
      ['<html>oops</html>', SmsProviderError],
    ];
    for (const [answer, cls] of cases) {
      api.next.push(textOf(answer));
      const e = await testTool.rejectionOf(sms.send({ to: first, text: 'Hi' }));
      assert.ok(e instanceof cls, `${answer}: ${String(e)}`);
    }
    const statuses: [number, SmsErrorClass][] = [
      [401, SmsAuthenticationError],
      [403, SmsAuthenticationError],
      [400, SmsRejectedError],
      [429, SmsQuotaError],
      [500, SmsProviderError],
      [503, SmsUnavailableError],
    ];
    for (const [status, cls] of statuses) {
      api.next.push(textOf('Error', status));
      const e = await testTool.rejectionOf(sms.send({ to: first, text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)}: ${String(e)}`);
    }
    api.next.push(textOf('01', 401));
    await assert.rejects(sms.send({ to: first, text: 'Hi' }), SmsAuthenticationError);
    // An answer that reads as JSON, or as bytes.
    api.next.push({ status: 200, headers: { 'content-type': 'application/json' }, body: '10' });
    await assert.rejects(sms.send({ to: first, text: 'Hi' }), SmsUnavailableError);
    api.next.push({ status: 200, body: Buffer.from('ID:777') });
    assert.equal((await sms.send({ to: first, text: 'Hi' })).messageId, '777');
  });

  test('[sms-t166] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: first, text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t167] no credentials, a control character in them, or commercial messages without a recipient type stop the connect', async () => {
    attachFetch();
    const none = SmsMobildev.named('none').configure({ username: 'velo', password: '' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.mobildev.missing-credentials',
    );
    const wrong = SmsMobildev.named('wrong')
      .configure({ username: 'velo', password: 'a\u0000b' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(wrong.connect()),
      'leyyo.sms.mobildev.wrong-option',
    );
    const iys = SmsMobildev.named('iys')
      .configure({ ...KEYS, isCommercial: true })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(iys.connect()),
      'leyyo.sms.mobildev.missing-iys-recipient-type',
    );
  });
});

describe('package', () => {
  test('[sms-t168] the config and the addresses', () => {
    assert.equal(SMS_MOBILDEV_CONFIG, 'leyyo.sms.mobildev.SmsMobildevConfig');
    assert.equal(SMS_MOBILDEV_BASE_URL, 'https://xmlapi.mobildev.com');
    assert.equal(SMS_MOBILDEV_TEST_URL, 'https://test-xmlapi.mobildev.com');
    assert.equal(typeof SmsMobildevConfig, 'function');
  });
});

describe("BTK's rule for sender ids", () => {
  test('[sms-t1012] a sender id of fewer than 3 characters, with two spaces in a row or imitating a number is refused before the call', async () => {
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

  test('[sms-t1013] the from of the options that breaks the rule stops the connect; a phone number or a short code is not checked', async () => {
    for (const [name, from] of [
      ['short', 'Ab'],
      ['spaces', 'Ve  lo'],
      ['digits', 'O85O3O5I'],
    ] as const) {
      const sms = SmsMobildev.named(name)
        .configure({ ...KEYS, from })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.mobildev.wrong-sender-id',
        from,
      );
    }
    attachFetch();
    for (const [name, from] of [
      ['phone', '+12025550100'],
      ['code', '12345'],
      ['id', ' Velo '],
    ] as const) {
      const sms = SmsMobildev.named(name)
        .configure({ ...KEYS, baseUrl: api.url(), from })
        .attach();
      await sms.connect();
    }
  });
});
