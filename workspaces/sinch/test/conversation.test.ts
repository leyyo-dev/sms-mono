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
  SmsReportSignatureError,
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
} from '@leyyo/sms';
import { SMS_SINCH_CONVERSATION_BASE_URLS, SmsSinch, type SmsSinchOptions } from '@leyyo/sms-sinch';
import { attachFetch, useFakeApi } from './fake-api.ts';
import {
  ACCESS_KEY,
  callbackOf,
  CONVERSATION,
  conversationErrorOf,
  KEYS,
  messageOf,
  tokenOf,
} from './sinch-api.ts';

const api = useFakeApi((request) =>
  request.path === '/oauth2/token' ? tokenOf('velo-oauth') : messageOf(api.delivered),
);

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** The path of `messages:send` of the project of the tests. */
const SEND = `/v1/projects/${ACCESS_KEY.projectId}/messages:send`;

/** A Sinch connection of the Conversation API to the fake, open. */
async function connected(extra: Partial<SmsSinchOptions> = {}): Promise<SmsSinch> {
  attachFetch();
  const sms = SmsSinch.configure({
    ...ACCESS_KEY,
    ...CONVERSATION,
    baseUrl: api.url(),
    tokenUrl: `${api.url()}/oauth2/token`,
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

/** A delivery receipt of the SMS channel, as the `MESSAGE_DELIVERY` trigger posts it. */
function receiptOf(status: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app_id: CONVERSATION.appId,
    accepted_time: '2026-12-19T10:00:00.000Z',
    event_time: '2026-12-19T10:00:05.250Z',
    project_id: ACCESS_KEY.projectId,
    message_delivery_report: {
      message_id: '01VELOMSG00000000000000001',
      conversation_id: '01VELOCONV0000000000000001',
      status,
      channel_identity: { channel: 'SMS', identity: '447700900123', app_id: '' },
      contact_id: '01VELOCONTACT0000000000001',
      metadata: 'R-1001',
      processing_mode: 'CONVERSATION',
      ...extra,
    },
    message_metadata: '{"sms_batch_id":"01VELOBATCH","number_of_message_parts":1}',
  };
}

describe('the Conversation API', () => {
  test('[sms-t1046] one messages:send per recipient with the OAuth token of the access key; the message id of each', async () => {
    const before = api.requests().length;
    const sms = await connected({ callbackUrl: 'https://velo.example/sms/sinch', maxParts: 3 });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    // One token for both calls.
    testMatch.same(requests.map((r) => r.path).sort(), [SEND, SEND, '/oauth2/token'].sort());
    const grant = requests.find((r) => r.path === '/oauth2/token');
    const basic = Buffer.from(`${ACCESS_KEY.keyId}:${ACCESS_KEY.keySecret}`).toString('base64');
    assert.equal(grant?.headers.authorization, `Basic ${basic}`);
    const sends = requests.filter((r) => r.path === SEND);
    assert.ok(sends.every((r) => r.method === 'POST'));
    assert.ok(sends.every((r) => r.headers.authorization === 'Bearer velo-oauth'));
    const identityOf = (body: unknown): string => JSON.stringify(body);
    testMatch.same(
      sends.map((r) => r.body).sort((a, b) => identityOf(a).localeCompare(identityOf(b))),
      ['+12025550142', '+447700900123']
        .map((to) => ({
          app_id: CONVERSATION.appId,
          recipient: { identified_by: { channel_identities: [{ channel: 'SMS', identity: to }] } },
          message: { text_message: { text: 'Your bike waits at the branch.' } },
          channel_priority_order: ['SMS'],
          channel_properties: { SMS_SENDER: '+12025550100', SMS_MAX_NUMBER_OF_MESSAGE_PARTS: '3' },
          callback_url: 'https://velo.example/sms/sinch',
          // The reference comes back as `metadata` of the delivery receipt; the tags are dropped.
          message_metadata: 'R-1001',
        }))
        .sort((a, b) => identityOf(a).localeCompare(identityOf(b))),
    );
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => /^01VELOMSG\d{17}$/.test(r.messageId ?? '')));
    assert.notEqual(sent.results[0]?.messageId, sent.results[1]?.messageId);

    // Without a sender, the default originator of the SMS channel; a reference over 1,024
    // characters is dropped.
    const bare = SmsSinch.named('bare')
      .configure({
        ...ACCESS_KEY,
        ...CONVERSATION,
        region: 'eu',
        baseUrl: api.url(),
        tokenUrl: `${api.url()}/oauth2/token`,
      })
      .attach();
    await bare.connect();
    await bare.send({ to: '+12025550142', text: 'Hi', reference: 'r'.repeat(1025) });
    testMatch.same(api.requests().at(-1)?.body, {
      app_id: CONVERSATION.appId,
      recipient: {
        identified_by: { channel_identities: [{ channel: 'SMS', identity: '+12025550142' }] },
      },
      message: { text_message: { text: 'Hi' } },
      channel_priority_order: ['SMS'],
    });
  });

  test('[sms-t1047] refused before the call: a template, a send time, a validity; a setup without an app or its key, a wrong region or API stops the connect', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsSinch['send']>[0]][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['send-at', { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 60_000) }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 3_600_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);

    const codeOf = (name: string, options: SmsSinchOptions): Promise<string | undefined> =>
      testTool.rejectionCodeOf(SmsSinch.named(name).configure(options).attach().connect());
    const missing = 'leyyo.sms.sinch.missing-conversation-credentials';
    assert.equal(await codeOf('no-app', { ...ACCESS_KEY, api: 'conversation' }), missing);
    // The API token of a service plan is of the SMS REST API only.
    assert.equal(await codeOf('plan', { ...KEYS, ...CONVERSATION }), missing);
    assert.equal(
      await codeOf('no-secret', { ...ACCESS_KEY, ...CONVERSATION, keySecret: '' }),
      missing,
    );
    assert.equal(
      await codeOf('region', { ...ACCESS_KEY, ...CONVERSATION, region: 'au' }),
      'leyyo.sms.sinch.invalid-conversation-region',
    );
    assert.equal(
      await codeOf('api', { ...KEYS, api: 'rcs' as 'sms' }),
      'leyyo.sms.sinch.invalid-api',
    );
    testMatch.same(SMS_SINCH_CONVERSATION_BASE_URLS, {
      us: 'https://us.conversation.api.sinch.com',
      eu: 'https://eu.conversation.api.sinch.com',
      br: 'https://br.conversation.api.sinch.com',
    });
    const eu = SmsSinch.named('eu')
      .configure({ ...ACCESS_KEY, ...CONVERSATION, region: 'eu' })
      .attach();
    await eu.connect();
    assert.equal(eu.native.baseUrl, 'https://eu.conversation.api.sinch.com');
  });

  test('[sms-t1048] errors by their status, a breached credit limit as quota, a 404 as authentication; the status name is the reason; an answer without a message id', async () => {
    const sms = await connected();
    // The token first, so the answers below are of messages:send.
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const cases: [ReturnType<typeof conversationErrorOf>, SmsErrorClass][] = [
      [conversationErrorOf(400, 'INVALID_ARGUMENT'), SmsRejectedError],
      [conversationErrorOf(401, 'UNAUTHENTICATED'), SmsAuthenticationError],
      [conversationErrorOf(403, 'PERMISSION_DENIED'), SmsAuthenticationError],
      [
        conversationErrorOf(403, 'PERMISSION_DENIED', 'BILLING_CREDIT_LIMIT_BREACHED: fake'),
        SmsQuotaError,
      ],
      [conversationErrorOf(403, 'BILLING_CREDIT_LIMIT_BREACHED'), SmsQuotaError],
      // The app is not of the project, or not of the region called.
      [conversationErrorOf(404, 'NOT_FOUND'), SmsAuthenticationError],
      [conversationErrorOf(429, 'RESOURCE_EXHAUSTED'), SmsQuotaError],
      [conversationErrorOf(500, 'INTERNAL'), SmsProviderError],
      [conversationErrorOf(501, 'UNIMPLEMENTED'), SmsProviderError],
      [conversationErrorOf(503, 'UNAVAILABLE'), SmsUnavailableError],
      [{ status: 401, body: '' }, SmsAuthenticationError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
    api.next.push(conversationErrorOf(400, 'INVALID_ARGUMENT'));
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    assert.equal(e.params['reason'], 'INVALID_ARGUMENT');
    api.next.push({ status: 200, body: { accepted_time: '2026-12-19T10:00:00.000Z' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
    // One refused recipient leaves the other accepted.
    api.next.push(conversationErrorOf(400, 'INVALID_ARGUMENT'));
    const sent = await sms.send({ to: ['+12025550142', '+447700900123'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
  });

  test('[sms-t1049] a signed delivery receipt of the SMS channel is one report; another callback gives none; a wrong or missing signature is refused; no secret', async () => {
    const sms = SmsSinch.configure({ ...ACCESS_KEY, ...CONVERSATION }).attach();
    const id = '01VELOMSG00000000000000001';
    const at = '2026-12-19T10:00:05.250Z';
    assert.deepEqual(await sms.report(callbackOf(receiptOf('DELIVERED'))), [
      { messageId: id, to: '+447700900123', status: 'delivered', providerStatus: 'DELIVERED', at },
    ]);
    const reason = {
      code: 'RECIPIENT_NOT_REACHABLE',
      description: 'fake',
      sub_code: 'UNSPECIFIED',
    };
    assert.deepEqual(await sms.report(callbackOf(receiptOf('FAILED', { reason }))), [
      {
        messageId: id,
        to: '+447700900123',
        status: 'failed',
        providerStatus: 'FAILED',
        reason: 'RECIPIENT_NOT_REACHABLE',
        at,
      },
    ]);
    const statusOf = async (status: string): Promise<string | undefined> =>
      (await sms.report(callbackOf(receiptOf(status))))[0]?.status;
    assert.equal(await statusOf('QUEUED_ON_CHANNEL'), 'queued');
    assert.equal(await statusOf('SWITCHING_CHANNEL'), 'unknown');
    assert.equal(await statusOf('VELO_NEW'), 'unknown');
    // A receipt of another channel of the app, another trigger, a receipt without a message id.
    const rcs = { channel_identity: { channel: 'RCS', identity: '447700900123' } };
    assert.deepEqual(await sms.report(callbackOf(receiptOf('DELIVERED', rcs))), []);
    assert.deepEqual(await sms.report(callbackOf({ contact_create_notification: {} })), []);
    assert.deepEqual(await sms.report(callbackOf(receiptOf('DELIVERED', { message_id: '' }))), []);

    const signed = callbackOf(receiptOf('DELIVERED'));
    const refused: (typeof signed)[] = [
      callbackOf(receiptOf('DELIVERED'), 'another-secret'),
      { ...signed, body: `${signed.body} ` },
      { ...signed, headers: {} },
      {
        ...signed,
        headers: { ...signed.headers, 'x-sinch-webhook-signature-nonce': '01VELONONCE2' },
      },
      {
        ...signed,
        headers: { ...signed.headers, 'x-sinch-webhook-signature-timestamp': '1797674406' },
      },
      {
        ...signed,
        headers: { ...signed.headers, 'x-sinch-webhook-signature-algorithm': 'HmacSHA1' },
      },
    ];
    for (const wire of refused) {
      const e = await testTool.rejectionOf(sms.report(wire));
      assert.ok(e instanceof SmsReportSignatureError, String(e));
    }
    // The secret in the address is of the SMS REST API; it does not open a Conversation callback.
    const noSecret = SmsSinch.named('no-secret')
      .configure({
        ...ACCESS_KEY,
        api: 'conversation',
        appId: CONVERSATION.appId,
        reportSecret: 'k',
      })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(noSecret.report(signed)),
      'leyyo.sms.sinch.no-webhook-secret',
    );
  });
});
