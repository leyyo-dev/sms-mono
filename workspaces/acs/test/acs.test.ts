import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, DeveloperError, envSource, provider, registry, Sealed } from '@leyyo/core';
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
  type SmsMessage,
} from '@leyyo/sms';
import {
  SMS_ACS_API_VERSION,
  SMS_ACS_CONFIG,
  SMS_ACS_LOGIN_URL,
  SMS_ACS_MAX_RECIPIENTS,
  SMS_ACS_MAX_TEXT,
  SMS_ACS_SCOPE,
  SmsAcs,
  SmsAcsConfig,
  type SmsAcsOptions,
} from '@leyyo/sms-acs';
import { attachFetch, useFakeApi } from './fake-api.ts';
import {
  acsErrorOf,
  answerOf,
  connectionStringOf,
  isSigned,
  itemOf,
  sentOf,
  TENANT_ID,
  tokenOf,
  validationOf,
} from './acs-api.ts';

const login = useFakeApi(() => tokenOf(login.delivered));
const api = useFakeApi((request) => sentOf(request, api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  login.next.length = 0;
  api.next.length = 0;
});

/** An ACS connection to the fake with the access key, open. */
async function connected(extra: Partial<SmsAcsOptions> = {}): Promise<SmsAcs> {
  attachFetch();
  const sms = SmsAcs.configure({
    connectionString: connectionStringOf(api.url()),
    from: '+18005550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

/** The options of the Entra ID mode against the fakes. */
function entraOf(extra: Partial<SmsAcsOptions> = {}): SmsAcsOptions {
  return {
    endpoint: api.url(),
    tenantId: TENANT_ID,
    clientId: 'client-1',
    clientSecret: 'secret-1',
    loginUrl: login.url(),
    from: '+18005550100',
    ...extra,
  };
}

/** A UUID as ACS takes it for `repeatabilityRequestId`. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('[3.1] the request', () => {
  test('[3.1.1] one signed request for every recipient; a result and an id per recipient', async () => {
    const before = api.requests().length;
    const sms = await connected({ isDeliveryReportEnabled: true, deliveryReportTimeoutS: 300 });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+15145550142'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, `/sms?api-version=${SMS_ACS_API_VERSION}`);
    assert.ok(isSigned(request), String(request.headers.authorization));
    const body = request.body as {
      smsRecipients: {
        to: string;
        repeatabilityRequestId: string;
        repeatabilityFirstSent: string;
      }[];
    };
    const [first, second] = body.smsRecipients;
    assert.match(String(first?.repeatabilityRequestId), UUID);
    assert.notEqual(first?.repeatabilityRequestId, second?.repeatabilityRequestId);
    assert.equal(first?.repeatabilityFirstSent, second?.repeatabilityFirstSent);
    assert.ok(!Number.isNaN(Date.parse(String(first?.repeatabilityFirstSent))));
    testMatch.same(
      { ...body, smsRecipients: body.smsRecipients.map((r) => r.to) },
      {
        from: '+18005550100',
        smsRecipients: ['+12025550142', '+15145550142'],
        message: 'Your bike waits at the branch.',
        smsSendOptions: {
          enableDeliveryReport: true,
          deliveryReportTimeoutInSeconds: 300,
          // The reference wins over the tags.
          tag: 'R-1001',
        },
      },
    );
    testMatch.same(sent.accepted, ['+12025550142', '+15145550142']);
    testMatch.same(
      sent.results.map((r) => r.messageId),
      [`20261121${String(api.delivered)}-0`, `20261121${String(api.delivered)}-1`],
    );
    assert.equal(sent.messageId, sent.results[0]?.messageId);
    assert.ok(sent.results.every((r) => r.segments === 1));
  });

  test('[3.1.2] the first tag without a reference; reports off by default', async () => {
    const sms = await connected();
    const sent = await sms.send({
      from: 'Velo',
      to: '+12025550142',
      text: 'Hi',
      tags: ['rental', 'late'],
    });
    assert.equal(sent.accepted.length, 1);
    testMatch.like(api.requests().at(-1)?.body, {
      from: 'Velo',
      smsSendOptions: { enableDeliveryReport: false, tag: 'rental' },
    });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    const body = api.requests().at(-1)?.body as Record<string, unknown>;
    testMatch.same(body['smsSendOptions'], { enableDeliveryReport: false });
  });

  test('[3.1.3] with Entra ID: a token at connect, sent as a bearer token', async () => {
    attachFetch();
    const tokensBefore = login.requests().length;
    const sms = SmsAcs.configure(entraOf()).attach();
    await sms.connect();
    const [token] = login.requests().slice(tokensBefore);
    assert.equal(token?.path, `/${TENANT_ID}/oauth2/v2.0/token`);
    assert.equal(new URLSearchParams(token.text).get('scope'), SMS_ACS_SCOPE);
    await sms.send({ to: '+12025550142', text: 'Hi' });
    await sms.ping();
    assert.equal(login.requests().length, tokensBefore + 1);
    assert.equal(
      api.requests().at(-1)?.headers.authorization,
      `Bearer acs-token-${String(login.delivered)}`,
    );
  });

  test('[3.1.4] refused before the call: no sender, a template, a schedule, a validity, too many recipients, a long text', async () => {
    const sms = await connected({ from: undefined });
    const before = api.requests().length;
    const many = Array.from(
      { length: SMS_ACS_MAX_RECIPIENTS + 1 },
      (_v, index) => `+1202555${String(index).padStart(4, '0')}`,
    );
    const cases: [string, SmsMessage][] = [
      ['from', { to: '+12025550142', text: 'Hi' }],
      ['template', { from: 'Velo', to: '+12025550142', template: { id: 'rental-ready' } }],
      [
        'send-at',
        { from: 'Velo', to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 3_600_000) },
      ],
      ['validity', { from: 'Velo', to: '+12025550142', text: 'Hi', validityMs: 60_000 }],
      ['to', { from: 'Velo', to: many, text: 'Hi' }],
      ['text', { from: 'Velo', to: '+12025550142', text: 'x'.repeat(SMS_ACS_MAX_TEXT + 1) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[3.1.5] a recipient ACS refuses is a refused result with its message', async () => {
    const sms = await connected();
    api.next.push(
      answerOf([
        itemOf('+12025550142', 'a'),
        itemOf('+15145550142', 400, 'Invalid To phone number format.'),
      ]),
    );
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    assert.equal(sent.messageId, sent.results[0]?.messageId);
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+15145550142']);
    testMatch.like(sent.results[1], {
      isAccepted: false,
      reason: 'Invalid To phone number format.',
    });
  });

  test('[3.1.6] an answer without a result or an id is a provider error', async () => {
    const sms = await connected();
    api.next.push(
      answerOf([]),
      answerOf([{ to: '+12025550142', successful: true, httpStatusCode: 202 }]),
      { status: 202 },
    );
    for (let index = 0; index < 3; index++) {
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof SmsProviderError, String(e));
    }
  });
});

describe('[3.2] errors', () => {
  test("[3.2.1] ACS's codes first, then the recipients of a validation answer, then the status", async () => {
    const sms = await connected();
    const cases: [ReturnType<typeof acsErrorOf>, SmsErrorClass][] = [
      [acsErrorOf(401, 'Unauthorized'), SmsAuthenticationError],
      [acsErrorOf(403, 'Forbidden'), SmsAuthenticationError],
      [acsErrorOf(400, 'Denied'), SmsAuthenticationError],
      [acsErrorOf(429, 'TooManyRequests'), SmsQuotaError],
      [acsErrorOf(400, 'BadRequest'), SmsRejectedError],
      [validationOf('SmsRecipients'), SmsInvalidNumberError],
      [validationOf('SmsRecipients[0].To'), SmsInvalidNumberError],
      [validationOf('Message'), SmsRejectedError],
      [acsErrorOf(503, 'ServiceUnavailable'), SmsUnavailableError],
      [acsErrorOf(500, 'InternalServerError'), SmsProviderError],
      [acsErrorOf(504, 'GatewayTimeout'), SmsTimeoutError],
    ];
    for (const [answer, cls] of cases) {
      api.next.push(answer);
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(answer.body)}: ${String(e)}`);
    }
  });

  test('[3.2.2] every recipient refused: the class of the first status', async () => {
    const sms = await connected();
    const cases: [number, SmsErrorClass][] = [
      [400, SmsInvalidNumberError],
      [403, SmsAuthenticationError],
      [429, SmsQuotaError],
      [503, SmsUnavailableError],
      [500, SmsProviderError],
    ];
    for (const [status, cls] of cases) {
      api.next.push(answerOf([itemOf('+12025550142', status, 'refused (fake)')]));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)}: ${String(e)}`);
    }
  });

  test('[3.2.3] a server nothing listens on, a send that runs out of time', async () => {
    attachFetch();
    const down = SmsAcs.named('down')
      .configure({ connectionString: connectionStringOf('http://127.0.0.1:9'), from: 'Velo' })
      .attach();
    await down.connect();
    await assert.rejects(down.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
    const slow = await connected({ callTimeoutMs: 300 });
    api.next.push('hang');
    await assert.rejects(slow.send({ to: '+12025550142', text: 'Hi' }), SmsTimeoutError);
  });

  test('[3.2.4] Entra ID refusing the client stops the connect', async () => {
    attachFetch();
    login.next.push({
      status: 401,
      body: { error: 'invalid_client', error_description: 'AADSTS7000215' },
    });
    const sms = SmsAcs.named('refused').configure(entraOf()).attach();
    const e = await testTool.rejectionOf(sms.connect());
    assert.ok(e instanceof SmsAuthenticationError, String(e));
  });

  test('[3.2.5] no credentials, or a tenant that is no id, is a developer error', async () => {
    attachFetch();
    const none = SmsAcs.named('none').configure({ endpoint: api.url() }).attach();
    const missing = await testTool.rejectionOf(none.connect());
    assert.equal(
      missing instanceof DeveloperError ? missing.code : undefined,
      'leyyo.sms.acs.missing-credentials',
    );
    const wrong = SmsAcs.named('wrong')
      .configure(entraOf({ tenantId: '../common' }))
      .attach();
    const tenant = await testTool.rejectionOf(wrong.connect());
    assert.equal(
      tenant instanceof DeveloperError ? tenant.code : undefined,
      'leyyo.sms.acs.invalid-tenant',
    );
  });

  test('[3.2.6] an http endpoint that is not this machine is a developer error', async () => {
    attachFetch();
    const plain = SmsAcs.named('plain')
      .configure({ connectionString: connectionStringOf('http://acs.example.com'), from: 'Velo' })
      .attach();
    const refused = await testTool.rejectionOf(plain.connect());
    assert.equal(
      refused instanceof DeveloperError ? refused.code : undefined,
      'leyyo.sms.acs.insecure-endpoint',
    );
  });
});

describe('[3.3] package', () => {
  test('[3.3.1] the config and the defaults', () => {
    assert.equal(SMS_ACS_CONFIG, 'leyyo.sms.acs.SmsAcsConfig');
    assert.equal(SMS_ACS_API_VERSION, '2026-01-23');
    assert.equal(SMS_ACS_LOGIN_URL, 'https://login.microsoftonline.com/');
    assert.equal(SMS_ACS_SCOPE, 'https://communication.azure.com/.default');
    assert.equal(SMS_ACS_MAX_RECIPIENTS, 100);
    assert.equal(SMS_ACS_MAX_TEXT, 2048);
  });

  test('[3.3.2] the main connection reads SMS_ACS_*', () => {
    vi.stubEnv(
      'SMS_ACS_CONNECTION_STRING',
      connectionStringOf('https://velo.communication.azure.example'),
    );
    vi.stubEnv('SMS_ACS_FROM', '+18005550100');
    vi.stubEnv('SMS_ACS_IS_DELIVERY_REPORT_ENABLED', 'true');
    vi.stubEnv('SMS_ACS_DELIVERY_REPORT_TIMEOUT_S', '600');
    vi.stubEnv('SMS_ACS_TEST_TO', '+12025550142');
    const sms = SmsAcs.configure(SMS_ACS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(sms.name, 'main');
    testMatch.like(sms.$leyyo.options(), {
      from: '+18005550100',
      isDeliveryReportEnabled: true,
      deliveryReportTimeoutS: 600,
    });
  });

  test('[3.3.3] the credentials, the addresses and the version are sealed', () => {
    const sealed = registry
      .decoratorsOf(SmsAcsConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 7);
    testMatch.same(sealed, [
      'apiVersion',
      'clientId',
      'clientSecret',
      'connectionString',
      'endpoint',
      'loginUrl',
      'tenantId',
    ]);
  });
});
