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
  SMS_CELLSYNT_BASE_URL,
  SMS_CELLSYNT_CONFIG,
  SMS_CELLSYNT_MAX_PARTS,
  SmsCellsynt,
  SmsCellsyntConfig,
  type SmsCellsyntOptions,
} from '@leyyo/sms-cellsynt';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { formOf, KEYS, sentOf, textOf } from './cellsynt-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

const first = '+447700900123';
const second = '+12025550142';

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Cellsynt connection to the fake, open. */
async function connected(
  extra: Partial<SmsCellsyntOptions> = {},
  name = 'main',
): Promise<SmsCellsynt> {
  attachFetch();
  const sms = SmsCellsynt.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

/** The form of the one request a send made. */
async function sentForm(sms: SmsCellsynt, message: Parameters<SmsCellsynt['send']>[0]) {
  const before = api.requests().length;
  await sms.send(message);
  const requests = api.requests().slice(before);
  assert.equal(requests.length, 1);
  return formOf(requests[0]);
}

describe('the request', () => {
  test('[sms-t643] one form POST per recipient, the credentials in the body, not in the address', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const start = Math.floor(Date.now() / 1000);
    const sent = await sms.send({
      to: [first, second],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
      validityMs: 3_600_000,
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.path, '/sms.php');
      assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['correlation-id'], undefined);
      assert.ok(!request.url.includes('password'), request.url);
    }
    const forms = requests.map((r) => formOf(r));
    const expiry = Number(forms[0]?.['expiry']);
    assert.ok(expiry >= start + 3600 && expiry <= start + 3602, String(expiry));
    testMatch.same(forms[0], {
      ...KEYS,
      destination: '00447700900123',
      type: 'text',
      charset: 'UTF-8',
      text: 'Your bike waits at the branch.',
      allowconcat: '1',
      originatortype: 'alpha',
      originator: 'Velo',
      expiry: String(expiry),
    });
    assert.deepEqual(
      forms.map((f) => f['destination']),
      ['00447700900123', '0012025550142'],
    );
    // The reference and the tags are dropped.
    assert.ok(forms.every((f) => !Object.values(f).includes('R-1001')));
    testMatch.same(sent.accepted, [first, second]);
    assert.ok(sent.results.every((r) => /^[0-9a-f]{32}$/.test(r.messageId ?? '')));
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[sms-t644] the type and the parts from the text; the ids of every part', async () => {
    const sms = await connected({ from: undefined });
    const plain = await sentForm(sms, { to: first, text: 'Your bike waits.' });
    assert.equal(plain['type'], 'text');
    assert.equal(plain['allowconcat'], '1');
    // No sender: the account's default.
    assert.equal(plain['originatortype'], undefined);
    assert.equal(plain['originator'], undefined);
    const unicode = await sentForm(sms, { to: first, text: 'Bisikletiniz şubede bekliyor.' });
    assert.equal(unicode['type'], 'unicode');
    assert.equal(unicode['text'], 'Bisikletiniz şubede bekliyor.');
    api.next.push(sentOf(77, 3));
    const before = api.requests().length;
    const long = await sms.send({ to: first, text: 'x'.repeat(400) });
    assert.equal(formOf(api.requests().at(before))['allowconcat'], '3');
    assert.equal(long.results[0]?.segments, 3);
    assert.equal(long.results[0].messageId, (770).toString(16).padStart(32, '0'));
  });

  test('[sms-t645] the originator type of each kind of sender', async () => {
    const sms = await connected();
    const cases: [string, string, string][] = [
      ['Velo', 'alpha', 'Velo'],
      ['+447700900100', 'numeric', '447700900100'],
      ['72456', 'shortcode', '72456'],
    ];
    for (const [from, type, value] of cases) {
      const form = await sentForm(sms, { from, to: first, text: 'Hi' });
      assert.equal(form['originatortype'], type, from);
      assert.equal(form['originator'], value, from);
    }
  });

  test('[sms-t646] refused before the call: a template, a scheduled send, more than 6 parts', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsCellsynt['send']>[0]][] = [
      ['template', { to: first, template: { id: 'T1' } }],
      ['send-at', { to: first, text: 'Hi', sendAt: new Date(Date.now() + 3_600_000) }],
      ['text', { to: first, text: 'x'.repeat(153 * SMS_CELLSYNT_MAX_PARTS + 1) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    // Six parts go.
    await sms.send({ to: first, text: 'x'.repeat(153 * SMS_CELLSYNT_MAX_PARTS) });
  });

  test('[sms-t647] a refused number is a refused result with the error text; the others are sent', async () => {
    const sms = await connected();
    api.next.push(textOf('Error: Parameter destination has an invalid value'));
    const sent = await sms.send({ to: [first, second], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    assert.equal(
      sent.results.find((r) => !r.isAccepted)?.reason,
      'Parameter destination has an invalid value',
    );
  });
});

describe('errors', () => {
  test('[sms-t648] the error texts of the gateway first, in a 200 or with a status, then the status', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [textOf('Error: Out of credits'), SmsQuotaError],
      [textOf('Error: Invalid username or password'), SmsAuthenticationError],
      [textOf('Error: Parameter destination must be set'), SmsInvalidNumberError],
      [textOf('Error: Parameter originator has an invalid value'), SmsRejectedError],
      [textOf('Error: Something new'), SmsRejectedError],
      [textOf('Error: Out of credits', 402), SmsQuotaError],
      [textOf('<html>oops</html>'), SmsProviderError],
      [textOf('OK:'), SmsProviderError],
      [textOf('Unauthorized', 401), SmsAuthenticationError],
      [textOf('Too Many Requests', 429), SmsQuotaError],
      [textOf('Bad Request', 400), SmsRejectedError],
      [textOf('Internal Server Error', 500), SmsProviderError],
      [textOf('Service Unavailable', 503), SmsUnavailableError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: first, text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(reply.body)}: ${String(e)}`);
    }
    // An answer as bytes.
    api.next.push({ status: 200, body: Buffer.from('OK: abc') });
    assert.equal((await sms.send({ to: first, text: 'Hi' })).messageId, 'abc');
  });

  test('[sms-t649] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: first, text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t650] no credentials stop the connect', async () => {
    attachFetch();
    for (const [name, keys] of [
      ['no-user', { username: ' ', password: 'p' }],
      ['no-password', { username: 'u', password: '' }],
    ] as const) {
      const sms = SmsCellsynt.named(name).configure(keys).attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.cellsynt.missing-credentials',
      );
    }
  });
});

describe('package', () => {
  test('[sms-t651] the config, the address and the part limit', () => {
    assert.equal(SMS_CELLSYNT_CONFIG, 'leyyo.sms.cellsynt.SmsCellsyntConfig');
    assert.equal(SMS_CELLSYNT_BASE_URL, 'https://se-1.cellsynt.net');
    assert.equal(SMS_CELLSYNT_MAX_PARTS, 6);
    assert.equal(typeof SmsCellsyntConfig, 'function');
  });
});
