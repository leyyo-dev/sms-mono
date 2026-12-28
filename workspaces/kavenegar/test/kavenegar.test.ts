import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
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
} from '@leyyo/sms';
import {
  SMS_KAVENEGAR_BASE_URL,
  SMS_KAVENEGAR_CONFIG,
  SMS_KAVENEGAR_MAX_RECIPIENTS,
  SMS_KAVENEGAR_MAX_TEXT,
  SmsKavenegar,
  SmsKavenegarConfig,
  type SmsKavenegarOptions,
} from '@leyyo/sms-kavenegar';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import {
  answerOf,
  closedUrl,
  ENCODED_KEY,
  entriesOf,
  formOf,
  KEYS,
  sentOf,
} from './kavenegar-api.ts';

/** The numbers the fake refuses or fails, whatever the order the calls come in. */
const byNumber = new Map<string, Exclude<FakeAnswer, 'hang'>>();

const api = useFakeApi((request) =>
  request.path.endsWith('/account/info.json')
    ? answerOf(200, { remaincredit: 1_500_000, expiredate: 13548889, type: 'Master' })
    : (byNumber.get(formOf(request)['receptor'] ?? '') ?? sentOf(request)),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
  byNumber.clear();
});

// Obviously made-up Iranian numbers: 0912 000 00xx.
const ALI = '+989120000001';
const SARA = '+989120000002';
const ABROAD = '+447700900123';

/** A Kavenegar connection to the fake, open. */
async function connected(extra: Partial<SmsKavenegarOptions> = {}): Promise<SmsKavenegar> {
  attachFetch();
  const sms = SmsKavenegar.configure({ ...KEYS, baseUrl: api.url(), ...extra }).attach();
  await sms.connect();
  return sms;
}

/** What an error says became of its recipients. */
function outcomesOf(e: unknown): Record<string, readonly string[]> {
  assert.ok(e instanceof BaseError);
  return e.sensitive['recipients'] as Record<string, readonly string[]>;
}

describe('the request', () => {
  test('[sms-t1202] one form for every recipient, the key only in the path, the results by number', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    api.next.push(
      // In another order, in the forms Kavenegar writes.
      entriesOf(
        { messageid: 3, status: 5, receptor: '00447700900123' },
        { messageid: 2, status: 1, receptor: '9120000002' },
        { messageid: 1, status: 1, receptor: '09120000001' },
      ),
    );
    const sent = await sms.send({
      to: [ALI, SARA, ABROAD],
      text: 'دوچرخه شما آماده است & منتظر',
      from: '10004346',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const [request, ...rest] = api.requests().slice(before);
    assert.equal(rest.length, 0);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, `/v1/${ENCODED_KEY}/sms/send.json`);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    testMatch.same(formOf(request), {
      receptor: '00989120000001,00989120000002,00447700900123',
      message: 'دوچرخه شما آماده است & منتظر',
      sender: '10004346',
    });
    testMatch.same(
      sent.results.map((r) => [r.to, r.isAccepted, r.messageId]),
      [
        [ALI, true, '1'],
        [SARA, true, '2'],
        [ABROAD, true, '3'],
      ],
    );
    assert.equal(sent.messageId, '1');
  });

  test('[sms-t1203] a send time goes in whole seconds, rounded up; no sender leaves it to the account', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const seconds = Math.floor(Date.now() / 1000) + 86_400;
    await sms.send({ to: ALI, text: 'Hi', sendAt: new Date(seconds * 1000 + 1) });
    await sms.send({ to: ALI, text: 'Hi', from: '+9810004346' });
    const [timed, line] = api.requests().slice(before).map(formOf);
    assert.equal(timed?.['date'], String(seconds + 1));
    assert.equal(timed['sender'], undefined);
    assert.equal(line?.['sender'], '+9810004346');
    assert.equal(line['date'], undefined);
  });

  test('[sms-t1204] a template goes through verify/lookup, one recipient per call, without a sender', async () => {
    const sms = await connected({ from: '10004346' });
    const before = api.requests().length;
    byNumber.set('00989120000002', answerOf(411));
    const data = { token: '852596', token10: 'Kadıköy şube', token20: 'a b c' };
    const sent = await sms.send({ to: [ALI, SARA], template: { id: 'rental-ready', data } });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    assert.ok(requests.every((r) => r.url === `/v1/${ENCODED_KEY}/verify/lookup.json`));
    const own = requests.map(formOf).find((f) => f['receptor'] === '00989120000001');
    testMatch.same(own, {
      ...data,
      receptor: '00989120000001',
      template: 'rental-ready',
      type: 'sms',
    });
    testMatch.same(sent.accepted, [ALI]);
    testMatch.same(sent.refused, [SARA]);
    assert.equal(sent.results[1]?.reason, 'kavenegar-411');
  });

  test('[sms-t1205] refused before the call: a sender, a text, too many recipients, a template, a send time of it, a validity', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const to = ALI;
    const many = Array.from(
      { length: SMS_KAVENEGAR_MAX_RECIPIENTS + 1 },
      (_, i) => `+98912000${String(i).padStart(4, '0')}`,
    );
    const template = (
      data: Record<string, string>,
    ): { id: string; data: Record<string, string> } => ({
      id: 'rental-ready',
      data,
    });
    const cases: [string, Parameters<SmsKavenegar['send']>[0]][] = [
      ['from', { to, text: 'Hi', from: 'Velo' }],
      ['text', { to, text: 'a'.repeat(SMS_KAVENEGAR_MAX_TEXT + 1) }],
      ['to', { to: many, text: 'Hi' }],
      ['template', { to, template: { id: 'rental-ready' } }],
      ['template', { to, template: template({ token2: 'x' }) }],
      ['template', { to, template: template({ token: '1', branch: 'Kew' }) }],
      ['template', { to, template: template({ token: '1 2' }) }],
      ['template', { to, template: template({ token: '1\n2' }) }],
      ['template', { to, template: template({ token: '1'.repeat(101) }) }],
      ['template', { to, template: template({ token: '1', token10: 'a b c d e f g' }) }],
      [
        'send-at',
        { to, template: template({ token: '1' }), sendAt: new Date(Date.now() + 86_400_000) },
      ],
      ['validity', { to, text: 'Hi', validityMs: 60 * 60_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ to: many.slice(1), text: 'a'.repeat(SMS_KAVENEGAR_MAX_TEXT) });
    assert.equal(api.requests().length, before + 1);
  });
});

describe('the answer', () => {
  test('[sms-t1206] a recipient Kavenegar did not take is a refused result; all of them fail the send', async () => {
    const sms = await connected();
    api.next.push(
      entriesOf(
        { messageid: 1, status: 1, receptor: '09120000001' },
        { messageid: 2, status: 14, receptor: '09120000002' },
      ),
    );
    const sent = await sms.send({ to: [ALI, SARA], text: 'Hi' });
    testMatch.same(sent.accepted, [ALI]);
    testMatch.same(sent.refused, [SARA]);
    assert.equal(sent.results[1]?.reason, 'status-14');
    // A number answered twice was taken when one of its answers says so.
    api.next.push(
      entriesOf(
        { messageid: 3, status: 6, receptor: '09120000001' },
        { messageid: 4, status: 1, receptor: '09120000001' },
      ),
    );
    assert.equal((await sms.send({ to: ALI, text: 'Hi' })).messageId, '4');
    api.next.push(entriesOf({ messageid: 5, status: 13, receptor: '09120000001' }));
    const e = await testTool.rejectionOf(sms.send({ to: ALI, text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    assert.equal(e.params['reason'], 'status-13');
    testMatch.same(outcomesOf(e)['refused'], [ALI]);
  });

  test('[sms-t1207] a recipient the answer says nothing clear about is not-answered; with none accepted the send fails and leaves them unknown', async () => {
    const sms = await connected();
    const taken = { messageid: 1, status: 1, receptor: '09120000001' };
    const unclear = [
      [],
      [{ messageid: 2, status: 1, receptor: '09120000003' }],
      [{ status: 1, receptor: '09120000002' }],
      [{ messageid: 2, status: 99, receptor: '09120000002' }],
      [{ messageid: 2, receptor: '09120000002' }],
    ];
    for (const entries of unclear) {
      api.next.push(entriesOf(taken, ...entries));
      const sent = await sms.send({ to: [ALI, SARA], text: 'Hi' });
      testMatch.same(sent.accepted, [ALI]);
      assert.equal(sent.results[0]?.messageId, '1');
      assert.equal(sent.results[1]?.reason, 'not-answered', JSON.stringify(entries));
    }
    const refused = { messageid: 1, status: 6, receptor: '09120000001' };
    for (const answer of [answerOf(200, null), answerOf(200, []), entriesOf(refused)]) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: [ALI, SARA], text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, JSON.stringify(answer));
      testMatch.same(outcomesOf(e)['unknown'], [ALI, SARA]);
      testMatch.same(outcomesOf(e)['refused'], []);
    }
  });
});

describe('errors', () => {
  test('[sms-t1208] the code of the answer first (also in a 200), then the status', async () => {
    const sms = await connected();
    const codes: [readonly number[], SmsErrorClass][] = [
      [[401, 403, 407, 416, 426, 427, 501], SmsAuthenticationError],
      [[411], SmsInvalidNumberError],
      [[418, 429, 451], SmsQuotaError],
      [[409], SmsUnavailableError],
      [[402, 405], SmsProviderError],
      [
        [400, 404, 406, 412, 413, 414, 415, 417, 419, 420, 422, 424, 428, 431, 432, 607],
        SmsRejectedError,
      ],
      // Unknown to the docs.
      [[699], SmsProviderError],
    ];
    const cases: [Exclude<FakeAnswer, 'hang'>, SmsErrorClass, string | undefined][] = [];
    for (const [list, cls] of codes) {
      for (const code of list) {
        // 607 and 699 are no HTTP statuses.
        // `fetch` itself hides a 407 (a proxy's), so its code is read only from a 200 here.
        const statuses = code > 599 ? [200, 400] : code === 407 ? [200] : [200, code];
        for (const status of statuses) {
          const expected = code === 699 && status === 400 ? SmsRejectedError : cls;
          cases.push([answerOf(code, null, status), expected, `kavenegar-${String(code)}`]);
        }
      }
    }
    cases.push(
      // The status is the code when the body does not say it; not for a 5xx (a proxy).
      [{ status: 418 }, SmsQuotaError, 'kavenegar-418'],
      [{ status: 501 }, SmsProviderError, undefined],
      [{ status: 503, body: 'Service Unavailable' }, SmsUnavailableError, undefined],
      [{ status: 504, body: 'Gateway Timeout' }, SmsTimeoutError, undefined],
      // A success code under an error status is no success.
      [answerOf(200, [], 500), SmsProviderError, undefined],
      [{ status: 200, body: '<html></html>' }, SmsProviderError, undefined],
      [{ status: 200, body: {} }, SmsProviderError, undefined],
    );
    for (const [reply, cls, reason] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: ALI, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
      assert.equal(e.params['reason'], reason, JSON.stringify(reply));
    }
  });

  test('[sms-t1209] an outcome is told right without the error of the client: not reached is unsent, a 5xx or a timeout unknown', async () => {
    const off = await connected({ baseUrl: await closedUrl() });
    const away = await testTool.rejectionOf(off.send({ to: ALI, text: 'Hi' }));
    assert.ok(away instanceof SmsUnavailableError);
    testMatch.same(outcomesOf(away)['unsent'], [ALI]);
    const sms = SmsKavenegar.named('short')
      .configure({ ...KEYS, baseUrl: api.url(), callTimeoutMs: 200 })
      .attach();
    await sms.connect();
    const cases: [FakeAnswer, SmsErrorClass, string][] = [
      [{ status: 500 }, SmsProviderError, 'unknown'],
      [answerOf(409), SmsUnavailableError, 'unknown'],
      ['hang', SmsTimeoutError, 'unknown'],
      [answerOf(418), SmsQuotaError, 'unsent'],
      [answerOf(413), SmsRejectedError, 'refused'],
    ];
    for (const [answer, cls, outcome] of cases) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: ALI, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer)}: ${inspect(e, { depth: 6 })}`);
      testMatch.same(outcomesOf(e)[outcome], [ALI]);
    }
  });

  test('[sms-t1210] ping reads the account; a refused key fails it; no API key stops the connect', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.ping();
    const [request] = api.requests().slice(before);
    assert.equal(request?.url, `/v1/${ENCODED_KEY}/account/info.json`);
    api.next.push(answerOf(403));
    await assert.rejects(sms.ping(), SmsAuthenticationError);
    const none = SmsKavenegar.named('no-key').configure({ apiKey: ' ' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.kavenegar.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t1215] the config, the address and the limits', () => {
    assert.equal(SMS_KAVENEGAR_CONFIG, 'leyyo.sms.kavenegar.SmsKavenegarConfig');
    assert.equal(typeof SmsKavenegarConfig, 'function');
    assert.equal(SMS_KAVENEGAR_BASE_URL, 'https://api.kavenegar.com');
    assert.equal(SMS_KAVENEGAR_MAX_RECIPIENTS, 200);
    assert.equal(SMS_KAVENEGAR_MAX_TEXT, 1800);
  });
});
