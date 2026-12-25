import { afterEach, describe, test, vi } from 'vitest';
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
  SmsTimeoutError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
} from '@leyyo/sms';
import {
  SMS_NETGSM_BASE_URL,
  SMS_NETGSM_CONFIG,
  SMS_NETGSM_MAX_RECIPIENTS,
  SMS_NETGSM_SANDBOX_URL,
  SmsNetgsm,
  SmsNetgsmConfig,
  type SmsNetgsmOptions,
} from '@leyyo/sms-netgsm';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import {
  answerOf,
  bodyOf,
  errorOf,
  KEYS,
  loginErrorOf,
  sentOf,
  TOKEN,
  tokenOf,
} from './netgsm-api.ts';

const api = useFakeApi((request) => answerOf(request, api.delivered));

afterEach(() => {
  vi.useRealTimers();
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Netgsm connection to the fake, open. */
async function connected(extra: Partial<SmsNetgsmOptions> = {}, name = 'main'): Promise<SmsNetgsm> {
  attachFetch();
  const sms = SmsNetgsm.named(name)
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', ...extra })
    .attach();
  await sms.connect();
  return sms;
}

/** The requests after `before`. */
function since(before: number): ReturnType<typeof api.requests> {
  return api.requests().slice(before);
}

describe('the request', () => {
  test('[sms-t180] logs in once, then one job of a record per recipient with the Bearer token', async () => {
    const before = api.requests().length;
    const sms = await connected({ iysFilter: 'BRAND', partnerCode: 'P1', appName: 'velo' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    // A day ahead, on a whole second; Istanbul is UTC+3 all year.
    const sendAt = new Date(Math.floor(Date.now() / 1000) * 1000 + 24 * 3_600_000);
    const istanbul = (t: number): string =>
      `${new Date(t + 3 * 3_600_000).toISOString().slice(0, 19)}+03:00`;
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
      sendAt,
      validityMs: 2 * 60 * 60 * 1000,
    });
    const [login, send] = since(before);
    assert.equal(login?.method, 'POST');
    assert.equal(login.path, '/auth/v3/token');
    assert.equal(login.headers.authorization, undefined);
    assert.equal(login.headers['correlation-id'], undefined);
    testMatch.same(bodyOf(login), { ...KEYS, scope: 'sms:send' });
    assert.equal(send?.method, 'POST');
    assert.equal(send.path, '/sms/v3/send');
    assert.equal(send.headers.authorization, `Bearer ${TOKEN}`);
    testMatch.same(bodyOf(send), {
      sender: 'Velo',
      messages: [
        { text: 'Your bike waits at the branch.', recipient: '+12025550142' },
        { text: 'Your bike waits at the branch.', recipient: '+447700900123' },
      ],
      encoding: 'DEFAULT',
      iysFilter: 'BRAND',
      // The wall clock of Istanbul, UTC+3.
      startAt: istanbul(sendAt.getTime()),
      stopAt: istanbul(sendAt.getTime() + 2 * 3_600_000),
      partnerCode: 'P1',
      referenceId: 'R-1001',
      appName: 'velo',
    });
    assert.ok(sent.messageId.startsWith('1793099129746'));
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    // The token is kept: the next send makes no login.
    await sms.send({ to: '+12025550142', text: 'Hi' });
    testMatch.same(
      since(before).map((r) => r.path),
      ['/auth/v3/token', '/sms/v3/send', '/sms/v3/send'],
    );
  });

  test('[sms-t181] the character set from the text, or the options', async () => {
    const sms = await connected();
    const cases: [string, string][] = [
      ['Bisikletiniz şubede sizi bekliyor.', 'TURKISH'],
      ['Ödeme alindi, Ümit.', 'DEFAULT'],
      ['Ваш велосипед ждёт.', 'UNICODE'],
      ['Bisiklet şubede 🚲', 'UNICODE'],
    ];
    for (const [text, encoding] of cases) {
      const before = api.requests().length;
      await sms.send({ to: '+12025550142', text });
      const send = since(before).find((r) => r.path === '/sms/v3/send');
      assert.equal(bodyOf(send)['encoding'], encoding, text);
    }
    const forced = await connected({ encoding: 'UNICODE' }, 'forced');
    const before = api.requests().length;
    await forced.send({ to: '+12025550142', text: 'Hi' });
    const send = since(before).find((r) => r.path === '/sms/v3/send');
    assert.equal(bodyOf(send)['encoding'], 'UNICODE');
  });

  test('[sms-t630] a Turkish text counts its parts with the Turkish shift table, as Netgsm bills it', async () => {
    const sms = await connected();
    assert.equal(sms.shiftTable, 'turkish');
    // 155 septets: one part with the table, three as UCS-2.
    const sent = await sms.send({ to: '+12025550142', text: `ş${'a'.repeat(153)}` });
    testMatch.like(sent.results[0], { isAccepted: true, segments: 1 });
  });

  test('[sms-t182] the refused records are refused results with their reason', async () => {
    const sms = await connected();
    await sms.send({ to: '+12025550142', text: 'Hi' });
    api.next.push(
      sentOf(7, [{ index: 1, recipient: '+447700900123', reason: 'NO_INTERNATIONAL_PERMISSION' }]),
    );
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+447700900123']);
    assert.equal(sent.results.length, 2);
    testMatch.like(sent.results[1], {
      isAccepted: false,
      reason: 'NO_INTERNATIONAL_PERMISSION',
    });
  });

  test('[sms-t183] the subscriber number without +90; a long reference is dropped', async () => {
    const sms = await connected({ from: '+900000000000' });
    const before = api.requests().length;
    await sms.send({ to: '+12025550142', text: 'Hi', reference: 'R'.repeat(51) });
    const body = bodyOf(since(before).find((r) => r.path === '/sms/v3/send'));
    assert.equal(body['sender'], '0000000000');
    assert.equal(body['referenceId'], undefined);
    assert.equal(body['startAt'], undefined);
  });

  test('[sms-t634] a template: one entry per recipient on /sms/v3/send/template, its values as params', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      template: { id: '1234567', data: { code: '4821', branch: 'Kadıköy' } },
      reference: 'R-1001',
    });
    const send = since(before).find((r) => r.path.startsWith('/sms/'));
    assert.equal(send?.path, '/sms/v3/send/template');
    testMatch.same(bodyOf(send), {
      sender: 'Velo',
      templates: [
        {
          templateId: 1234567,
          recipient: '+12025550142',
          params: { code: '4821', branch: 'Kadıköy' },
        },
        {
          templateId: 1234567,
          recipient: '+447700900123',
          params: { code: '4821', branch: 'Kadıköy' },
        },
      ],
      referenceId: 'R-1001',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    // Without values no params; a forced encoding goes along, the text being Netgsm's.
    const turkish = await connected({ encoding: 'TURKISH' }, 'turkish');
    const at = api.requests().length;
    await turkish.send({ to: '+12025550142', template: { id: '42' } });
    const plain = api
      .requests()
      .slice(at)
      .find((r) => r.path.startsWith('/sms/'));
    testMatch.same(bodyOf(plain), {
      sender: 'Velo',
      templates: [{ templateId: 42, recipient: '+12025550142' }],
      encoding: 'TURKISH',
    });
  });

  test('[sms-t184] refused before the call: the sender, a template, too many numbers, the times', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_NETGSM_MAX_RECIPIENTS + 1 },
      (_, i) => `+1202555${String(i).padStart(4, '0')}`,
    );
    const later = new Date();
    later.setMonth(later.getMonth() + 19);
    const cases: [string, Parameters<SmsNetgsm['send']>[0]][] = [
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['from', { from: '12345', to: '+12025550142', text: 'Hi' }],
      ['from', { from: '+12025550100', to: '+12025550142', text: 'Hi' }],
      // Netgsm's template ids are numbers; at most 20 recipients a call.
      ['template', { from: 'Velo', to: '+12025550142', template: { id: 'T1' } }],
      ['template', { from: 'Velo', to: '+12025550142', template: { id: '0' } }],
      ['to', { from: 'Velo', to: many, text: 'Hi' }],
      ['to', { from: 'Velo', to: many.slice(0, 21), template: { id: '42' } }],
      [
        'validity',
        { from: 'Velo', to: '+12025550142', text: 'Hi', validityMs: 21 * 3_600_000 + 1 },
      ],
      ['send-at', { from: 'Velo', to: '+12025550142', text: 'Hi', sendAt: later }],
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
  test('[sms-t185] the codes of Netgsm first, then the status', async () => {
    const sms = await connected();
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [errorOf(403, 'FORBIDDEN', 'sub user may not use the sms api'), SmsAuthenticationError],
      [errorOf(422, 'REJECTED_HEADER', 'NOT_REGISTERED'), SmsAuthenticationError],
      [errorOf(422, 'REJECTED_IYS', 'sender header has no iys brand code'), SmsAuthenticationError],
      [errorOf(429, 'RATE_LIMITED', 'send rate limit exceeded'), SmsQuotaError],
      [
        errorOf(429, 'RATE_LIMITED', 'sending is suspended for this account'),
        SmsAuthenticationError,
      ],
      [errorOf(400, 'INVALID_REQUEST', '1 field(s) rejected'), SmsRejectedError],
      [errorOf(400, 'INVALID_SEND_WINDOW'), SmsRejectedError],
      [errorOf(413, 'INVALID_REQUEST'), SmsRejectedError],
      [
        errorOf(422, 'NO_DELIVERABLE_MESSAGES', 'all 1 messages rejected', [
          { index: 0, recipient: '+12025550142', reason: 'INVALID_RECIPIENT' },
        ]),
        SmsInvalidNumberError,
      ],
      [
        errorOf(422, 'NO_DELIVERABLE_MESSAGES', 'all 1 messages rejected', [
          { index: 0, recipient: '+12025550142', reason: 'MESSAGE_TOO_LONG' },
        ]),
        SmsRejectedError,
      ],
      [errorOf(500, 'INTERNAL_ERROR', 'internal error'), SmsProviderError],
      [errorOf(503, 'SERVICE_UNAVAILABLE'), SmsUnavailableError],
      [
        { status: 502, body: 'Bad Gateway', headers: { 'content-type': 'text/plain' } },
        SmsUnavailableError,
      ],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    api.next.push({ status: 202, body: { status: 'QUEUED' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t186] a 401 of a send forgets the token: the next send logs in again', async () => {
    const sms = await connected();
    await sms.send({ to: '+12025550142', text: 'Hi' });
    api.next.push(errorOf(401, 'UNAUTHENTICATED', 'invalid or expired token'));
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsAuthenticationError);
    const before = api.requests().length;
    api.next.push(tokenOf('velo-token-2'));
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const [login, send] = since(before);
    assert.equal(login?.path, '/auth/v3/token');
    assert.equal(send?.headers.authorization, 'Bearer velo-token-2');
  });

  test('[sms-t187] the errors of the login', async () => {
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [loginErrorOf(401, 'invalid_credentials'), SmsAuthenticationError],
      [loginErrorOf(403, 'ip_not_allowed'), SmsAuthenticationError],
      [loginErrorOf(403, 'service_not_activated'), SmsAuthenticationError],
      [loginErrorOf(429, 'too_many_failed_attempts'), SmsQuotaError],
      [loginErrorOf(429, 'rate_limited'), SmsQuotaError],
      [loginErrorOf(502, 'service_misconfigured'), SmsUnavailableError],
      [{ status: 200, body: { token_type: 'Bearer' } }, SmsProviderError],
    ];
    const sms = await connected();
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
  });

  test('[sms-t188] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t189] no user name or password stops the connect', async () => {
    attachFetch();
    const none = SmsNetgsm.named('none').configure({ username: ' ', password: '' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.connect()),
      'leyyo.sms.netgsm.missing-credentials',
    );
  });
});

describe('package', () => {
  test('[sms-t190] the config, the addresses and the recipient limit', () => {
    assert.equal(SMS_NETGSM_CONFIG, 'leyyo.sms.netgsm.SmsNetgsmConfig');
    assert.equal(SMS_NETGSM_BASE_URL, 'https://ext-api.netgsm.com.tr');
    assert.equal(SMS_NETGSM_SANDBOX_URL, 'https://ext-sandbox.netgsm.com.tr');
    assert.equal(SMS_NETGSM_MAX_RECIPIENTS, 100);
    assert.equal(typeof SmsNetgsmConfig, 'function');
  });
});

describe("BTK's rule for sender ids", () => {
  test('[sms-t1008] a sender id of fewer than 3 characters, with two spaces in a row or imitating a number is refused before the call', async () => {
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

  test('[sms-t1009] the from of the options that breaks the rule stops the connect; a phone number or a short code is not checked', async () => {
    for (const [name, from] of [
      ['short', 'Ab'],
      ['spaces', 'Ve  lo'],
      ['digits', 'O85O3O5I'],
    ] as const) {
      const sms = SmsNetgsm.named(name)
        .configure({ ...KEYS, from })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.netgsm.wrong-sender-id',
        from,
      );
    }
    attachFetch();
    for (const [name, from] of [
      ['phone', '+12025550100'],
      ['code', '12345'],
      ['id', ' Velo '],
    ] as const) {
      const sms = SmsNetgsm.named(name)
        .configure({ ...KEYS, baseUrl: api.url(), from })
        .attach();
      await sms.connect();
    }
  });
});

describe('a login that fails', () => {
  test('[sms-t1123] a login that is down, or outlasts callTimeoutMs, leaves the recipients unsent', async () => {
    const sms = await connected({ callTimeoutMs: 200 });
    for (const [answer, cls] of [
      [{ status: 503, body: {} }, SmsUnavailableError],
      ['hang', SmsTimeoutError],
    ] as const) {
      api.next.push(answer);
      const error = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(error instanceof cls);
      testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
    }
  });

  test('[sms-t1124] a send that joined the login of another one is not failed by the time limit of that one', async () => {
    const sms = await connected({ callTimeoutMs: 400 });
    api.next.push('hang');
    const first = testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const second = sms.send({ to: '+447700900123', text: 'Hi' });
    assert.ok((await first) instanceof SmsTimeoutError);
    testMatch.same((await second).accepted, ['+447700900123']);
  });
});

describe('the renewal of the token', () => {
  test('[sms-t1127] a renewal that is down or hangs fails no send while the token is valid; past its end the send fails', async () => {
    const from = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now: from });
    const sms = await connected({ callTimeoutMs: 200 });
    const send = () => sms.send({ to: '+12025550142', text: 'Hi' });
    api.next.push({ body: { access_token: 'velo-old', token_type: 'Bearer', expires_in: 3600 } });
    await send();
    for (const [minute, answer] of [
      [56, { status: 503, body: {} }],
      [57, 'hang'],
    ] as const) {
      vi.setSystemTime(from + minute * 60_000);
      const before = api.requests().length;
      api.next.push(answer);
      testMatch.same((await send()).accepted, ['+12025550142']);
      await vi.waitFor(() => {
        assert.equal(since(before).length, 2);
      });
      const message = since(before).find((r) => r.path !== '/auth/v3/token');
      assert.equal(message?.headers.authorization, 'Bearer velo-old');
    }
    vi.setSystemTime(from + 61 * 60_000);
    api.next.push({ status: 503, body: {} });
    assert.ok((await testTool.rejectionOf(send())) instanceof SmsUnavailableError);
  });
});
