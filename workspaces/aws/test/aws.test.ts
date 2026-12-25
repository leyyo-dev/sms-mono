import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  BaseError,
  config,
  envSource,
  registry,
  Sealed,
  ServiceUnavailableError,
} from '@leyyo/core';
import { awsCredentials } from '@leyyo/cloud-aws';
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
import { SMS_AWS_CONFIG, SmsAws, SmsAwsConfig, type SmsAwsOptions } from '@leyyo/sms-aws';
import { useFakeApi } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './aws-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  smses.$testReset();
  config.$testReset();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  api.next.length = 0;
});

/** A connection to the fake API, open. */
async function connected(extra: Partial<SmsAwsOptions> = {}): Promise<SmsAws> {
  const sms = SmsAws.configure({
    region: 'eu-west-1',
    ...KEYS,
    endpoint: api.url(),
    from: '+12025550100',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

/** The JSON bodies of the requests after `before`, sorted by their recipient. */
function bodiesAfter(before: number): Record<string, unknown>[] {
  return api
    .requests()
    .slice(before)
    .map((r) => r.body as Record<string, unknown>)
    .sort((a, b) =>
      String(a['DestinationPhoneNumber']).localeCompare(String(b['DestinationPhoneNumber'])),
    );
}

describe('the request', () => {
  test('[sms-t66] one signed SendTextMessage per recipient, JSON 1.0; the MessageId per result', async () => {
    const before = api.requests().length;
    const sms = await connected({
      messageType: 'TRANSACTIONAL',
      configurationSetName: 'rentals',
      maxPrice: '0.05',
      keyword: 'VELO',
      protectConfigurationId: 'protect-1',
      isDryRun: true,
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: ['+12025550142', '+15145550142'],
      text: 'Your bike waits at the branch.',
      validityMs: 90_500,
      reference: 'R-1001',
      tags: ['rental', 'kind=receipt'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    const [first] = requests;
    assert.equal(first?.method, 'POST');
    assert.equal(first.path, '/');
    assert.equal(first.headers['x-amz-target'], 'PinpointSMSVoiceV2.SendTextMessage');
    assert.equal(first.headers['content-type'], 'application/x-amz-json-1.0');
    assert.match(
      String(first.headers.authorization),
      /^AWS4-HMAC-SHA256 Credential=AKIDVELOEXAMPLE\/\d{8}\/eu-west-1\/sms-voice\/aws4_request, /,
    );
    testMatch.same(bodiesAfter(before)[0], {
      DestinationPhoneNumber: '+12025550142',
      OriginationIdentity: '+12025550100',
      MessageBody: 'Your bike waits at the branch.',
      MessageType: 'TRANSACTIONAL',
      ConfigurationSetName: 'rentals',
      MaxPrice: '0.05',
      Keyword: 'VELO',
      ProtectConfigurationId: 'protect-1',
      DryRun: true,
      // Seconds, rounded up.
      TimeToLive: 91,
      Context: { reference: 'R-1001', rental: 'true', kind: 'receipt' },
    });
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+15145550142']);
    assert.ok(sent.results.every((r) => r.messageId?.startsWith('velo-aws-') === true));
    assert.ok(sent.results.every((r) => r.segments === 1));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t67] the origination identity of the options without a from; none without either', async () => {
    const pool = 'arn:aws:sms-voice:eu-west-1:123456789012:pool/pool-velo';
    const sms = await connected({ from: undefined, originationIdentity: pool });
    let before = api.requests().length;
    await sms.send({ to: '+12025550142', text: 'Hi' });
    testMatch.same(bodiesAfter(before)[0], {
      DestinationPhoneNumber: '+12025550142',
      OriginationIdentity: pool,
      MessageBody: 'Hi',
    });
    // The message's sender wins.
    before = api.requests().length;
    await sms.send({ from: 'Velo', to: '+12025550142', text: 'Hi' });
    testMatch.like(bodiesAfter(before)[0], { OriginationIdentity: 'Velo' });
    const bare = SmsAws.named('bare')
      .configure({ region: 'eu-west-1', ...KEYS, endpoint: api.url() })
      .attach();
    await bare.connect();
    before = api.requests().length;
    const sent = await bare.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    testMatch.same(bodiesAfter(before)[0], {
      DestinationPhoneNumber: '+12025550142',
      MessageBody: 'Hi',
    });
  });

  test('[sms-t68] the context keeps five entries; tags that do not fit are dropped', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({
      to: '+12025550142',
      text: 'Hi',
      reference: 'R-1001',
      tags: ['a', 'reference=x', 'two words=x', `${'k'.repeat(101)}=x`, 'b', 'c', 'd', 'e'],
    });
    assert.equal(api.requests().length, before + 1);
    testMatch.same(bodiesAfter(before)[0]?.['Context'], {
      reference: 'R-1001',
      a: 'true',
      b: 'true',
      c: 'true',
      d: 'true',
    });
  });

  test('[sms-t69] refused before the call: a template, a schedule, a long text, a sender id with a space, a validity out of range', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, SmsMessage][] = [
      ['template', { to: '+12025550142', template: { id: 'rental-ready' } }],
      ['send-at', { to: '+12025550142', text: 'Hi', sendAt: new Date(Date.now() + 3_600_000) }],
      ['text', { to: '+12025550142', text: 'x'.repeat(1601) }],
      ['from', { from: 'Velo Rent', to: '+12025550142', text: 'Hi' }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 4000 }],
      ['validity', { to: '+12025550142', text: 'Hi', validityMs: 259_201_000 }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t70] a refused number is a refused result; the others are sent', async () => {
    const sms = await connected();
    api.next.push(
      errorOf(400, 'ConflictException', { Reason: 'DESTINATION_PHONE_NUMBER_OPTED_OUT' }),
    );
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'DESTINATION_PHONE_NUMBER_OPTED_OUT' },
    );
  });
});

describe('errors', () => {
  test('[sms-t71] the name and the reason of the API first, then the name, then the status', async () => {
    const sms = await connected();
    const number = [{ Name: 'DestinationPhoneNumber', Message: 'Invalid phone number' }];
    const cases: [number, string, string | undefined, SmsErrorClass][] = [
      [400, 'ConflictException', 'DESTINATION_PHONE_NUMBER_OPTED_OUT', SmsRejectedError],
      [400, 'ConflictException', 'DESTINATION_PHONE_NUMBER_NOT_VERIFIED', SmsAuthenticationError],
      [400, 'ConflictException', 'NO_ORIGINATION_IDENTITIES_FOUND', SmsAuthenticationError],
      [
        400,
        'ConflictException',
        'DESTINATION_COUNTRY_BLOCKED_BY_PROTECT_CONFIGURATION',
        SmsInvalidNumberError,
      ],
      [400, 'ConflictException', 'SOMETHING_NEW', SmsRejectedError],
      [400, 'ValidationException', 'DESTINATION_COUNTRY_BLOCKED', SmsInvalidNumberError],
      [400, 'ValidationException', 'COUNTRY_NOT_ENABLED', SmsInvalidNumberError],
      [400, 'ValidationException', 'SENDER_ID_NOT_REGISTERED', SmsAuthenticationError],
      [
        400,
        'ValidationException',
        'INVALID_IDENTITY_FOR_DESTINATION_COUNTRY',
        SmsAuthenticationError,
      ],
      [400, 'ValidationException', 'PRICE_OVER_THRESHOLD', SmsQuotaError],
      [400, 'ValidationException', 'INVALID_PARAMETER', SmsRejectedError],
      [400, 'AccessDeniedException', 'ACCOUNT_DISABLED', SmsAuthenticationError],
      [400, 'ResourceNotFoundException', undefined, SmsAuthenticationError],
      [400, 'ServiceQuotaExceededException', 'MONTHLY_SPEND_LIMIT_REACHED_FOR_TEXT', SmsQuotaError],
      [400, 'ThrottlingException', undefined, SmsQuotaError],
      [400, 'UnrecognizedClientException', undefined, SmsAuthenticationError],
      [403, 'InvalidSignatureException', undefined, SmsAuthenticationError],
      [500, 'InternalServerException', undefined, SmsProviderError],
      [503, 'ServiceUnavailable', undefined, SmsUnavailableError],
      [422, 'SomethingNewException', undefined, SmsRejectedError],
      [504, 'SomethingNewException', undefined, SmsTimeoutError],
    ];
    for (const [status, name, reason, cls] of cases) {
      api.next.push(errorOf(status, name, reason === undefined ? {} : { Reason: reason }));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${String(status)} ${name} ${String(reason)}: ${String(e)}`);
    }
    api.next.push(
      errorOf(400, 'ValidationException', { Reason: 'FIELD_VALIDATION_FAILED', Fields: number }),
    );
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsInvalidNumberError);
    api.next.push({ body: {} });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[sms-t72] a server nothing listens on is unavailable; one that does not answer runs out of time', async () => {
    const down = SmsAws.named('down')
      .configure({ region: 'eu-west-1', ...KEYS, endpoint: 'http://127.0.0.1:9' })
      .attach();
    await down.connect();
    await assert.rejects(down.send({ to: '+12025550142', text: 'Hi' }), SmsUnavailableError);
    const slow = await connected({ callTimeoutMs: 300 });
    api.next.push('hang');
    await assert.rejects(slow.send({ to: '+12025550142', text: 'Hi' }), SmsTimeoutError);
  });
});

describe('package', () => {
  test('[sms-t73] the config', () => {
    assert.equal(SMS_AWS_CONFIG, 'leyyo.sms.aws.SmsAwsConfig');
    assert.equal(typeof SmsAwsConfig, 'function');
  });

  test('[sms-t74] the main connection reads SMS_AWS_*', () => {
    vi.stubEnv('SMS_AWS_REGION', 'eu-west-1');
    vi.stubEnv('SMS_AWS_ORIGINATION_IDENTITY', 'pool-velo');
    vi.stubEnv('SMS_AWS_MESSAGE_TYPE', 'PROMOTIONAL');
    vi.stubEnv('SMS_AWS_IS_DRY_RUN', 'true');
    vi.stubEnv('SMS_AWS_TEST_TO', '+12025550142');
    const sms = SmsAws.configure(SMS_AWS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(sms.name, 'main');
    testMatch.like(sms.$leyyo.options(), {
      region: 'eu-west-1',
      originationIdentity: 'pool-velo',
      messageType: 'PROMOTIONAL',
      isDryRun: true,
    });
  });

  test('[sms-t75] the credentials, the addresses and the sender are sealed', () => {
    const sealed = registry
      .decoratorsOf(SmsAwsConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 12);
    testMatch.same(sealed, [
      'accessKeyId',
      'endpoint',
      'externalId',
      'originationIdentity',
      'profile',
      'region',
      'reportTopicArn',
      'roleArn',
      'roleSessionName',
      'secretAccessKey',
      'sessionToken',
      'webIdentityTokenFile',
    ]);
  });

  test('[sms-t76] the credential fields of @leyyo/cloud-aws are read under SMS_AWS_*, the region also from AWS_REGION', () => {
    vi.stubEnv('SMS_AWS_REGION', undefined);
    vi.stubEnv('AWS_REGION', 'eu-west-1');
    vi.stubEnv('SMS_AWS_PROFILE', 'sms');
    vi.stubEnv('SMS_AWS_ROLE_ARN', 'arn:aws:iam::1:role/sms');
    const sms = SmsAws.configure(SMS_AWS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(sms.name, 'main');
    testMatch.like(sms.$leyyo.options(), {
      region: 'eu-west-1',
      profile: 'sms',
      roleArn: 'arn:aws:iam::1:role/sms',
    });
  });

  test('[sms-t77] credential options that do not fit together fail at connect, before AWS', async () => {
    const sms = SmsAws.named('half')
      .configure({ region: 'eu-west-1', accessKeyId: 'AKIDTEST' })
      .attach();
    const error = await testTool.rejectionOf(sms.connect());
    assert.equal((error as { code?: string }).code, 'leyyo.cloud.aws.partial-credentials');
  });
});

describe('credentials that do not come', () => {
  test('[sms-t1130] credentials that fail, or outlast callTimeoutMs, leave the recipients unsent', async () => {
    const down = new ServiceUnavailableError({ provider: 'aws', op: 'credentials-timeout' });
    const answers = [() => Promise.reject(down), () => new Promise<never>(() => undefined)];
    for (const answer of answers) {
      vi.spyOn(awsCredentials, 'sdkProviderOf').mockReturnValue(answer);
      const sms = await connected({ callTimeoutMs: 200 });
      const error = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(error instanceof BaseError);
      testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
      smses.$testReset();
    }
  });

  test('[sms-t1131] a send that joined the credentials read of another one is not failed by the time limit of that one', async () => {
    const reading = Promise.withResolvers<{ accessKeyId: string; secretAccessKey: string }>();
    vi.spyOn(awsCredentials, 'sdkProviderOf').mockReturnValue(() => reading.promise);
    const sms = await connected({ callTimeoutMs: 400 });
    const first = testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    await testTool.settle(250);
    const second = sms.send({ to: '+12025550143', text: 'Hi' });
    assert.ok((await first) instanceof SmsTimeoutError);
    reading.resolve({ accessKeyId: 'a', secretAccessKey: 'b' });
    testMatch.same((await second).accepted, ['+12025550143']);
  });

  test('[sms-t1132] every recipient that waits for the credentials is unsent, also with credentials of the SDK itself', async () => {
    const hang = (): Promise<never> => new Promise<never>(() => undefined);
    for (const isOwn of [false, true]) {
      vi.spyOn(awsCredentials, 'sdkProviderOf').mockReturnValue(isOwn ? undefined : hang);
      const setup = isOwn ? SmsAws.create().native({ credentials: hang }) : SmsAws.create();
      const sms = setup
        .configure({
          region: 'eu-west-1',
          endpoint: api.url(),
          from: '+12025550100',
          callTimeoutMs: 200,
        })
        .attach();
      await sms.connect();
      const to = ['+12025550142', '+12025550143', '+12025550144'];
      const error = await testTool.rejectionOf(sms.send({ to, text: 'Hi' }));
      assert.ok(error instanceof BaseError);
      testMatch.like(error.params, { recipients: { unsent: 3, unknown: 0 } });
      smses.$testReset();
    }
  });
});
