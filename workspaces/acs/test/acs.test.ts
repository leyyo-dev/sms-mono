import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  BaseError,
  config,
  DeveloperError,
  envSource,
  provider,
  registry,
  Sealed,
  ServiceUnavailableError,
} from '@leyyo/core';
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
  SMS_ACS_MAX_RECIPIENTS,
  SMS_ACS_MAX_TEXT,
  SMS_ACS_SCOPE,
  SmsAcs,
  SmsAcsConfig,
  type SmsAcsOptions,
} from '@leyyo/sms-acs';
import { azureCredentials } from '@leyyo/cloud-azure';
import { attachFetch, useFakeApi } from './fake-api.ts';
import {
  acsErrorOf,
  answerOf,
  connectionStringOf,
  isSigned,
  itemOf,
  sentOf,
  TENANT_ID,
  validationOf,
} from './acs-api.ts';

const api = useFakeApi((request) => sentOf(request, api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
  vi.restoreAllMocks();
});

/**
 * Stands in for the Entra ID credential of `@leyyo/cloud-azure`: counts its tokens, or fails as
 * `@azure/identity` does when Entra ID refuses the identity.
 */
function fakeEntra(refusal?: string): { readonly asked: SmsAcsOptions[]; tokens: () => number } {
  const asked: SmsAcsOptions[] = [];
  let count = 0;
  vi.spyOn(azureCredentials, 'credentialOf').mockImplementation((options) => {
    asked.push(options);
    return {
      getToken: (scopes) => {
        assert.deepEqual(scopes, [SMS_ACS_SCOPE]);
        if (refusal !== undefined) {
          return Promise.reject(Object.assign(new Error(refusal), { name: 'AuthenticationError' }));
        }
        count++;
        return Promise.resolve({
          token: `acs-token-${String(count)}`,
          expiresOnTimestamp: Date.now() + 3_600_000,
        });
      },
    };
  });
  return { asked, tokens: () => count };
}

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
    from: '+18005550100',
    ...extra,
  };
}

/** A UUID as ACS takes it for `repeatabilityRequestId`. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('the request', () => {
  test('[sms-t35] one signed request for every recipient; a result and an id per recipient', async () => {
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

  test('[sms-t36] the first tag without a reference; reports off by default', async () => {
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

  test('[sms-t37] with Entra ID: a token at connect, sent as a bearer token', async () => {
    attachFetch();
    const entra = fakeEntra();
    const sms = SmsAcs.configure(entraOf()).attach();
    await sms.connect();
    assert.equal(entra.tokens(), 1);
    testMatch.like(entra.asked[0], { tenantId: TENANT_ID, clientId: 'client-1' });
    await sms.send({ to: '+12025550142', text: 'Hi' });
    await sms.ping();
    // The token is kept until it is near its end.
    assert.equal(entra.tokens(), 1);
    assert.equal(api.requests().at(-1)?.headers.authorization, 'Bearer acs-token-1');
  });

  test('[sms-t38] refused before the call: no sender, a template, a schedule, a validity, too many recipients, a long text', async () => {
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

  test('[sms-t39] a recipient ACS refuses is a refused result with its message', async () => {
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

  test('[sms-t40] an answer without a result or an id is a provider error', async () => {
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

describe('errors', () => {
  test("[sms-t41] ACS's codes first, then the recipients of a validation answer, then the status", async () => {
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

  test('[sms-t42] every recipient refused: the class of the first status', async () => {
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

  test('[sms-t43] a server nothing listens on, a send that runs out of time', async () => {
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

  test('[sms-t323] a failed send is one request, never retried, without a correlation id or baggage', async () => {
    const sms = await connected();
    for (const answer of [acsErrorOf(503, 'ServiceUnavailable'), acsErrorOf(500, 'Internal')]) {
      const before = api.requests().length;
      api.next.push(answer);
      await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }));
      const requests = api.requests().slice(before);
      assert.equal(requests.length, 1);
      assert.equal(requests[0]?.headers['correlation-id'], undefined);
      assert.equal(requests[0]?.headers['baggage'], undefined);
    }
  });

  test('[sms-t44] Entra ID refusing the client stops the connect', async () => {
    attachFetch();
    fakeEntra('AADSTS7000215: Invalid client secret provided.');
    const sms = SmsAcs.named('refused').configure(entraOf()).attach();
    const e = await testTool.rejectionOf(sms.connect());
    assert.ok(e instanceof SmsAuthenticationError, String(e));
  });

  test('[sms-t45] no endpoint, or a connection string with Entra ID options, is a developer error', async () => {
    attachFetch();
    const none = SmsAcs.named('none').configure({ from: 'Velo' }).attach();
    const missing = await testTool.rejectionOf(none.connect());
    assert.equal(
      missing instanceof DeveloperError ? missing.code : undefined,
      'leyyo.sms.acs.missing-credentials',
    );
    const both = SmsAcs.named('both')
      .configure(entraOf({ connectionString: connectionStringOf(api.url()) }))
      .attach();
    const repeated = await testTool.rejectionOf(both.connect());
    assert.equal(
      repeated instanceof DeveloperError ? repeated.code : undefined,
      'leyyo.sms.acs.repeated-credential',
    );
  });

  test('[sms-t46] an http endpoint that is not this machine is refused at attach by the transport policy', () => {
    attachFetch();
    assert.equal(
      testTool.codeOf(() =>
        SmsAcs.named('plain')
          .configure({
            connectionString: connectionStringOf('http://acs.example.com'),
            from: 'Velo',
          })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
  });
});

describe('package', () => {
  test('[sms-t47] the config and the defaults', () => {
    assert.equal(SMS_ACS_CONFIG, 'leyyo.sms.acs.SmsAcsConfig');
    assert.equal(SMS_ACS_API_VERSION, '2026-01-23');
    assert.equal(SMS_ACS_SCOPE, 'https://communication.azure.com/.default');
    assert.equal(SMS_ACS_MAX_RECIPIENTS, 100);
    assert.equal(SMS_ACS_MAX_TEXT, 2048);
  });

  test('[sms-t48] the main connection reads SMS_ACS_*', () => {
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

  test('[sms-t49] the credentials, the addresses and the version are sealed', () => {
    const sealed = registry
      .decoratorsOf(SmsAcsConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 11);
    testMatch.same(sealed, [
      'apiVersion',
      'authorityHost',
      'clientCertificatePassword',
      'clientCertificatePath',
      'clientId',
      'clientSecret',
      'connectionString',
      'endpoint',
      'federatedTokenFile',
      'managedIdentityClientId',
      'tenantId',
    ]);
  });

  test('[sms-t50] the Entra ID fields of @leyyo/cloud-azure are read under SMS_ACS_*', () => {
    vi.stubEnv('SMS_ACS_ENDPOINT', 'https://velo.communication.azure.example');
    vi.stubEnv('SMS_ACS_MANAGED_IDENTITY_CLIENT_ID', 'sms-identity');
    vi.stubEnv('SMS_ACS_AUTHORITY_HOST', 'https://login.microsoftonline.us');
    const sms = SmsAcs.configure(SMS_ACS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(sms.name, 'main');
    testMatch.like(sms.$leyyo.options(), {
      managedIdentityClientId: 'sms-identity',
      authorityHost: 'https://login.microsoftonline.us',
    });
  });
});

describe('an Entra ID token the service refused', () => {
  test('[sms-t1140] its refusal and the time limit of the call reach the provider of the token', async () => {
    attachFetch();
    const told: unknown[] = [];
    const provide = Object.assign(
      (...given: unknown[]) => {
        told.push(given);
        return Promise.resolve('acs-token');
      },
      { refuse: (token: string) => void told.push(token) },
    );
    const bearer = vi.spyOn(azureCredentials, 'bearerOf').mockReturnValue(provide);
    const providerOf = async (): Promise<(call?: unknown) => Promise<string>> => {
      const sms = SmsAcs.configure(entraOf()).attach();
      await sms.connect();
      const client = sms.native as unknown as {
        _config: { tokenProvider: (call?: unknown) => Promise<string> };
      };
      return client._config.tokenProvider;
    };
    const wrapped = await providerOf();
    told.length = 0;
    assert.equal(await wrapped({ timeoutMs: 800 }), 'acs-token');
    assert.ok('refuse' in wrapped && typeof wrapped.refuse === 'function');
    (wrapped as unknown as { refuse(token: string): void }).refuse('acs-token');
    assert.deepEqual(told, [[{ timeoutMs: 800 }], 'acs-token']);
    // The provider of an older @leyyo/cloud-azure cannot be told, nor is the client led to try.
    smses.$testReset();
    bearer.mockReturnValue(() => Promise.resolve('old'));
    const old = await providerOf();
    assert.equal(await old(), 'old');
    assert.equal('refuse' in old, false);
  });
});

describe('an Entra ID token that does not come', () => {
  test('[sms-t1129] a token that fails, or outlasts callTimeoutMs, leaves the recipients unsent', async () => {
    attachFetch();
    let next = (): Promise<string> => Promise.resolve('acs-token');
    vi.spyOn(azureCredentials, 'bearerOf').mockReturnValue(() => next());
    const sms = SmsAcs.configure(entraOf({ callTimeoutMs: 200 })).attach();
    await sms.connect();
    const down = new ServiceUnavailableError({ provider: 'azure', op: 'credentials-timeout' });
    for (const answer of [() => Promise.reject(down), () => new Promise<string>(() => undefined)]) {
      next = answer;
      const error = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(error instanceof BaseError);
      testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
    }
  });
});
