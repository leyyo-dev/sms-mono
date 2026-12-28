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
  SMS_KALEYRA_BASE_URL,
  SMS_KALEYRA_BASE_URLS,
  SMS_KALEYRA_CONFIG,
  SmsKaleyra,
  SmsKaleyraConfig,
  type SmsKaleyraOptions,
} from '@leyyo/sms-kaleyra';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf, TEMPLATE } from './kaleyra-api.ts';

const api = useFakeApi((request) => sentOf(request, api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Kaleyra connection to the fake, open; `main` without a name. */
async function connected(
  extra: Partial<SmsKaleyraOptions> = {},
  name = 'main',
): Promise<SmsKaleyra> {
  attachFetch();
  const sms = SmsKaleyra.named(name)
    .configure({
      ...KEYS,
      baseUrl: api.url(),
      from: 'VELOIN',
      ...extra,
    })
    .attach();
  await sms.connect();
  return sms;
}

describe('the request', () => {
  test('[sms-t802] one JSON request to every recipient with the key, the route, the schedule and the callback profile', async () => {
    const before = api.requests().length;
    const sms = await connected({ messageType: 'TXN', callbackProfileId: 'IN_velo-profile' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    // Half a second over: the time is rounded up, never early.
    const second = Math.floor(Date.now() / 1000) * 1000 + 86_400_000;
    const sendAt = new Date(second + 500);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Bisikletiniz şubede sizi bekliyor.',
      sendAt,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, `/v1/${KEYS.sid}/messages`);
    assert.equal(request.headers['api-key'], KEYS.apiKey);
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    const body = request.body as Record<string, unknown>;
    testMatch.same(body, {
      to: '+12025550142,+447700900123',
      sender: 'VELOIN',
      type: 'TXN',
      body: 'Bisikletiniz şubede sizi bekliyor.',
      unicode: '1',
      time: `${new Date(second + 1000).toISOString().slice(0, 19)}+00:00`,
      ref_custom: ['R-1001'],
      callback_profile_id: 'IN_velo-profile',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.messageId.startsWith('ee8a0000-'));
    testMatch.same(
      sent.results.map((r) => r.messageId),
      [`${sent.messageId}:1`, `${sent.messageId}:2`],
    );
  });

  test('[sms-t803] only the given fields; a template on the IN pod; a reference over 50 characters is dropped', async () => {
    const before = api.requests().length;
    const sms = await connected({ region: 'in' });
    await sms.send({ to: '+12025550142', text: 'Your bike waits.', reference: 'x'.repeat(51) });
    await sms.send({ to: '+12025550142', template: TEMPLATE });
    const [plain, templated] = api.requests().slice(before);
    assert.equal(templated?.path, `/v1/${KEYS.sid}/messages`);
    testMatch.same(plain?.body, { to: '+12025550142', sender: 'VELOIN', body: 'Your bike waits.' });
    testMatch.same(templated.body, {
      to: '+12025550142',
      sender: 'VELOIN',
      template_id: TEMPLATE.id,
      template_data: TEMPLATE.data,
    });
  });

  test('[sms-t804] refused before the call: no sender, a validity, a far schedule, a long text, a template off the IN pod or with a long value, too many recipients for the route', async () => {
    const sms = await connected({ from: undefined });
    const otp = await connected({ messageType: 'otp' }, 'otp');
    const india = await connected({ region: 'in' }, 'india');
    const before = api.requests().length;
    const to = '+12025550142';
    const cases: [string, SmsKaleyra, Parameters<SmsKaleyra['send']>[0]][] = [
      ['from', sms, { to, text: 'Hi' }],
      ['validity', otp, { to, text: 'Hi', validityMs: 60_000 }],
      ['send-at', otp, { to, text: 'Hi', sendAt: new Date(Date.now() + 91 * 86_400_000) }],
      ['text', otp, { to, text: 'a'.repeat(4001) }],
      ['template', otp, { to, template: TEMPLATE }],
      ['template', india, { to, template: { id: TEMPLATE.id, data: { name: 'n'.repeat(31) } } }],
      ['to', otp, { to: [to, '+447700900123'], text: 'Hi' }],
    ];
    for (const [field, connection, message] of cases) {
      const e = await testTool.rejectionOf(connection.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t805] a recipient the answer does not list is refused; none listed fails the send', async () => {
    const sms = await connected();
    const answer = (recipients: string[]): FakeAnswer => ({
      status: 200,
      body: {
        id: 'req-1',
        data: recipients.map((recipient, i) => ({ message_id: `req-1:${String(i)}`, recipient })),
      },
    });
    api.next.push(answer(['447700900123']));
    const partial = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    testMatch.same(partial.accepted, ['+447700900123']);
    testMatch.same(
      partial.results.map((r) => [r.to, r.isAccepted, r.reason ?? r.messageId]),
      [
        ['+12025550142', false, 'not-answered'],
        ['+447700900123', true, 'req-1:0'],
      ],
    );
    api.next.push({ status: 200, body: { id: 'req-2', data: [] } });
    const whole = await sms.send({ to: ['+12025550142'], text: 'Hi' });
    assert.equal(whole.messageId, 'req-2');
    testMatch.same(whole.accepted, ['+12025550142']);
    api.next.push(answer(['15550000000', '15550000001', '15550000002']));
    await assert.rejects(
      sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' }),
      SmsRejectedError,
    );
  });

  test('[sms-t806] the region picks the address of the API', () => {
    assert.equal(SMS_KALEYRA_BASE_URL, 'https://api.kaleyra.io');
    testMatch.same(SMS_KALEYRA_BASE_URLS, {
      sg: 'https://api.kaleyra.io',
      in: 'https://api.in.kaleyra.io',
      eu: 'https://api.eu.kaleyra.io',
    });
  });
});

describe('errors', () => {
  test('[sms-t807] the codes of Kaleyra first, in a 200 or another status', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['E907', SmsInvalidNumberError],
      ['E418', SmsAuthenticationError],
      ['E110', SmsQuotaError],
      ['E106', SmsRejectedError],
      ['E401', SmsRejectedError],
      ['E402', SmsRejectedError],
      ['E404', SmsRejectedError],
      ['E413', SmsRejectedError],
      ['E622', SmsRejectedError],
      ['E999', SmsRejectedError],
    ];
    for (const [code, cls] of cases) {
      for (const status of [200, 400]) {
        api.next.push(errorOf(status, code));
        const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
        assert.ok(e instanceof cls, `${code} (${String(status)}): ${String(e)}`);
        assert.equal(e.params['reason'], code);
      }
    }
  });

  test('[sms-t808] without a code, the status; a 200 without an id fails as the provider', async () => {
    const sms = await connected();
    const cases: [FakeAnswer, SmsErrorClass][] = [
      [errorOf(400), SmsRejectedError],
      [errorOf(401), SmsAuthenticationError],
      [errorOf(403), SmsAuthenticationError],
      [errorOf(429), SmsQuotaError],
      [errorOf(500), SmsProviderError],
      [errorOf(503), SmsUnavailableError],
      [{ status: 200, body: { data: [] } }, SmsProviderError],
      [{ status: 200, body: 'ok' }, SmsProviderError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply)}: ${String(e)}`);
    }
  });

  test('[sms-t809] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
  });

  test('[sms-t810] no SID or API key, or a wrong region, stops the connect', async () => {
    attachFetch();
    const noKey = SmsKaleyra.named('no-key')
      .configure({ sid: KEYS.sid, apiKey: ' ', baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noKey.connect()),
      'leyyo.sms.kaleyra.missing-credentials',
    );
    const noSid = SmsKaleyra.named('no-sid')
      .configure({ sid: '', apiKey: KEYS.apiKey, baseUrl: api.url() })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noSid.connect()),
      'leyyo.sms.kaleyra.missing-credentials',
    );
    const wrong = SmsKaleyra.named('wrong')
      .configure({ ...KEYS, region: 'us' as 'sg' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(wrong.connect()),
      'leyyo.sms.kaleyra.invalid-region',
    );
  });
});

describe('package', () => {
  test('[sms-t811] the config and its FQN', () => {
    assert.equal(SMS_KALEYRA_CONFIG, 'leyyo.sms.kaleyra.SmsKaleyraConfig');
    assert.equal(typeof SmsKaleyraConfig, 'function');
  });
});
