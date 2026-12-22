import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { provider, type HookSet } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { FetchProvider } from '@leyyo/http-fetch';
import { SmsReportSignatureError, smses, type SmsHook, type SmsSettings } from '@leyyo/sms';
import {
  SmsAws,
  SmsAwsConfig,
  SmsAwsSetup,
  type SmsAwsNative,
  type SmsAwsOptions,
} from '@leyyo/sms-aws';
import { useFakeApi } from './fake-api.ts';
import { eventOf, notificationOf, snsSignerOf, TOPIC_ARN } from './sns-api.ts';

const day = 86_400_000;
const signer = snsSignerOf();
const other = snsSignerOf();
const expired = snsSignerOf({
  from: new Date(Date.now() - 3 * day),
  to: new Date(Date.now() - day),
});

/** What the fake Amazon SNS serves by path; anything else is the answer of a confirmation. */
const FILES: Readonly<Record<string, string>> = {
  '/SimpleNotificationService-velo.pem': signer.certificate,
  '/SimpleNotificationService-expired.pem': expired.certificate,
  '/SimpleNotificationService-broken.pem': 'no certificate',
  '/certificate.txt': signer.certificate,
};

// Stands in for the regional endpoint of Amazon SNS: its certificates and `ConfirmSubscription`.
const api = useFakeApi((request) => {
  const file = FILES[request.path];
  if (file !== undefined) {
    return { headers: { 'content-type': 'application/x-pem-file' }, body: Buffer.from(file) };
  }
  return request.path.endsWith('.pem')
    ? { status: 404, body: 'no such certificate' }
    : { headers: { 'content-type': 'text/xml' }, body: '<ConfirmSubscriptionResponse/>' };
});

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** The driver with the fake as its Amazon SNS host; its own check is asked through `isAllowed`. */
class LocalAws extends SmsAws {
  /** The connection made last. */
  static last: LocalAws | undefined;

  static override create(name?: string): SmsAwsSetup {
    return new SmsAwsSetup(
      name,
      (settings, n, library, hooks) => new LocalAws(n, settings, library, hooks),
      SmsAwsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsAwsOptions, SmsAwsOptions>,
    library: SmsAwsNative | undefined,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super(name, settings, library, hooks);
    LocalAws.last = this;
  }

  protected override isSnsUrl(url: URL): boolean {
    return url.origin === api.url() || super.isSnsUrl(url);
  }

  /** What the driver's own check says of an address. */
  isAllowed(url: string): boolean {
    return super.isSnsUrl(new URL(url));
  }
}

const OPTIONS: SmsAwsOptions = { region: 'eu-west-1', reportTopicArn: TOPIC_ARN };

/** A connection that takes the fake for Amazon SNS; never opened: a report needs no SDK. */
function attached(options: SmsAwsOptions = OPTIONS): SmsAws {
  if (provider.find(FetchProvider) === undefined) {
    FetchProvider.create().client({ timeoutMs: 5000 }).attach();
  }
  return LocalAws.configure(options).attach();
}

/** The address of a certificate of the fake. */
function certUrlOf(name = 'velo'): string {
  return `${api.url()}/SimpleNotificationService-${name}.pem`;
}

/** The call of Amazon SNS with a message as its body. */
function callOf(message: object): { url: string; headers: Record<string, string>; body: string } {
  return {
    url: '/sms/aws/reports',
    headers: { 'content-type': 'text/plain; charset=UTF-8' },
    body: JSON.stringify(message),
  };
}

/** The certificate requests the fake got since `from`. */
function fetchesOf(from: number): string[] {
  return api
    .requests()
    .slice(from)
    .map((r) => r.path);
}

describe('delivery reports', () => {
  test('[sms-t990] the report of a signed notification, by message status; the certificate is fetched once', async () => {
    const sms = attached();
    const before = api.requests().length;
    const cases: readonly (readonly [Record<string, unknown>, readonly unknown[]])[] = [
      [{}, ['velo-aws-1', '+12025550101', 'delivered', 'DELIVERED', null]],
      [
        {
          eventType: 'TEXT_SUCCESSFUL',
          messageStatus: 'SUCCESSFUL',
          messageStatusDescription: 'Message has been accepted by phone carrier',
        },
        ['velo-aws-1', '+12025550101', 'sent', 'SUCCESSFUL', null],
      ],
      [
        { eventType: 'TEXT_QUEUED', messageStatus: 'QUEUED' },
        ['velo-aws-1', '+12025550101', 'queued', 'QUEUED', null],
      ],
      [
        {
          eventType: 'TEXT_TTL_EXPIRED',
          messageStatus: 'TTL_EXPIRED',
          messageStatusDescription: 'Unable to deliver within TTL',
        },
        ['velo-aws-1', '+12025550101', 'expired', 'TTL_EXPIRED', 'Unable to deliver within TTL'],
      ],
      [
        {
          eventType: 'TEXT_CARRIER_BLOCKED',
          messageStatus: 'CARRIER_BLOCKED',
          messageStatusDescription: 'Blocked by the carrier',
        },
        ['velo-aws-1', '+12025550101', 'rejected', 'CARRIER_BLOCKED', 'Blocked by the carrier'],
      ],
      [
        {
          eventType: 'TEXT_UNREACHABLE',
          messageStatus: 'UNREACHABLE',
          messageStatusDescription: 'Phone is unreachable',
        },
        ['velo-aws-1', '+12025550101', 'failed', 'UNREACHABLE', 'Phone is unreachable'],
      ],
      // A status the page does not list says nothing; without one, the event type names it.
      [
        { eventType: 'TEXT_NEW', messageStatus: 'NEW', messageStatusDescription: undefined },
        ['velo-aws-1', '+12025550101', 'unknown', 'NEW', null],
      ],
      [
        { eventType: 'TEXT_INVALID', messageStatus: undefined, destinationPhoneNumber: undefined },
        ['velo-aws-1', null, 'rejected', 'INVALID', 'Message has been accepted by phone'],
      ],
    ];
    for (const [extra, expected] of cases) {
      const signed = signer.sign(notificationOf(eventOf(extra)), certUrlOf());
      const reports = await sms.report(callOf(signed));
      assert.deepEqual(
        reports.map((r) => [
          r.messageId,
          r.to ?? null,
          r.status,
          r.providerStatus,
          r.reason ?? null,
        ]),
        [expected],
      );
      assert.equal(reports[0]?.at, '2026-12-19T10:00:00.000Z');
    }
    // SignatureVersion 1 (SHA1withRSA), and a notification with a Subject.
    const first = signer.sign(
      { ...notificationOf(eventOf()), Subject: 'SMS event' },
      certUrlOf(),
      '1',
    );
    assert.equal((await sms.report(callOf(first))).length, 1);
    // No SMS event: a voice event, a message that is no event, an event without an id.
    for (const message of [
      eventOf({ eventType: 'VOICE_COMPLETED' }),
      eventOf({ messageId: undefined }),
      'Successfully validated SNS topic for AWS End User Messaging SMS event destination',
      '"text"',
    ]) {
      const signed = signer.sign(notificationOf(message), certUrlOf());
      assert.deepEqual(await sms.report(callOf(signed)), []);
    }
    // One certificate request for all of them.
    assert.deepEqual(fetchesOf(before), ['/SimpleNotificationService-velo.pem']);
  });

  test('[sms-t991] a message that cannot be verified is refused', async () => {
    const sms = attached();
    const good = signer.sign(notificationOf(eventOf()), certUrlOf());
    assert.equal((await sms.report(callOf(good))).length, 1);
    const before = api.requests().length;
    const refused: readonly (readonly [string, object, Record<string, string>?])[] = [
      ['a changed Message', { ...good, Message: JSON.stringify(eventOf({ messageId: 'x' })) }],
      ['a changed Timestamp', { ...good, Timestamp: '2026-12-19T11:00:00.000Z' }],
      ['an added Subject', { ...good, Subject: 'forged' }],
      ['the key of another signer', other.sign(notificationOf(eventOf()), certUrlOf())],
      [
        'the topic of another account',
        signer.sign(
          { ...notificationOf(eventOf()), TopicArn: 'arn:aws:sns:eu-west-1:999999999999:other' },
          certUrlOf(),
        ),
      ],
      ['SignatureVersion 3', { ...good, SignatureVersion: '3' }],
      ['the hash of another version', { ...good, SignatureVersion: '1' }],
      ['no Signature', { ...good, Signature: undefined }],
      ['a Signature that is no base64', { ...good, Signature: '***' }],
      ['no MessageId', { ...good, MessageId: undefined }],
      ['a line break in a field', { ...good, MessageId: 'n-1\nSubject\nx' }],
      ['another Type', { ...good, Type: 'Other' }],
      ['raw message delivery', good, { 'x-amz-sns-rawdelivery': 'true' }],
    ];
    for (const [what, message, headers] of refused) {
      const call = callOf(message);
      const error = await testTool.rejectionOf(
        sms.report({ ...call, headers: { ...call.headers, ...headers } }),
      );
      assert.ok(error instanceof SmsReportSignatureError, what);
    }
    for (const body of ['no json', '[]', JSON.stringify(eventOf())]) {
      const error = await testTool.rejectionOf(sms.report({ ...callOf({}), body }));
      assert.ok(error instanceof SmsReportSignatureError, body.slice(0, 10));
    }
    // None of them needed another certificate.
    assert.deepEqual(fetchesOf(before), []);
    // A certificate that is none, that is not there, that has expired, or that is no .pem.
    for (const url of [
      certUrlOf('broken'),
      certUrlOf('missing'),
      certUrlOf('expired'),
      `${api.url()}/certificate.txt`,
      `${certUrlOf()}?x=1`,
    ]) {
      const from = url === certUrlOf('expired') ? expired : signer;
      const error = await testTool.rejectionOf(
        sms.report(callOf(from.sign(notificationOf(eventOf()), url))),
      );
      assert.ok(error instanceof SmsReportSignatureError, url);
    }
    // Without the topic no report is read.
    smses.$testReset();
    const open = attached({ region: 'eu-west-1' });
    assert.equal(
      await testTool.rejectionCodeOf(open.report(callOf(good))),
      'leyyo.sms.aws.missing-report-topic',
    );
  });

  test('[sms-t1019] a subscription confirmation is verified, then confirmed with a GET of its SubscribeURL', async () => {
    const sms = attached();
    const confirmation = {
      Type: 'SubscriptionConfirmation',
      MessageId: 'c-1',
      Token: '2336412f37fb687f5d51e6e241d09c805a5a57b30d712f794cc5f6a988666d92',
      TopicArn: TOPIC_ARN,
      Message: `You have chosen to subscribe to the topic ${TOPIC_ARN}.\nTo confirm the subscription, visit the SubscribeURL included in this message.`,
      SubscribeURL: `${api.url()}/?Action=ConfirmSubscription&TopicArn=${TOPIC_ARN}&Token=2336412f37`,
      Timestamp: '2026-12-19T10:00:00.000Z',
    };
    const before = api.requests().length;
    assert.deepEqual(await sms.report(callOf(signer.sign(confirmation, certUrlOf()))), []);
    const calls = api.requests().slice(before);
    assert.deepEqual(
      calls.map((c) => [c.method, c.path]),
      [
        ['GET', '/SimpleNotificationService-velo.pem'],
        ['GET', '/'],
      ],
    );
    assert.deepEqual(Object.fromEntries(calls[1]?.query ?? []), {
      Action: 'ConfirmSubscription',
      TopicArn: TOPIC_ARN,
      Token: '2336412f37',
    });
    // A third party: nothing of the call's context, no credentials of the account.
    assert.equal(calls[1]?.headers['correlation-id'], undefined);
    assert.equal(calls[1]?.headers.authorization, undefined);
    const after = api.requests().length;
    // A forged confirmation, one of another topic and one whose address is off Amazon SNS are
    // refused and never visited; an unsubscribe confirmation is verified and not visited either.
    for (const message of [
      { ...signer.sign(confirmation, certUrlOf()), Token: 'forged' },
      signer.sign(
        { ...confirmation, TopicArn: 'arn:aws:sns:eu-west-1:999999999999:other' },
        certUrlOf(),
      ),
      signer.sign(
        { ...confirmation, SubscribeURL: 'https://velo.example/?Action=ConfirmSubscription' },
        certUrlOf(),
      ),
      signer.sign(
        { ...confirmation, SubscribeURL: 'http://sns.eu-west-1.amazonaws.com/?Action=x' },
        certUrlOf(),
      ),
    ]) {
      const error = await testTool.rejectionOf(sms.report(callOf(message)));
      assert.ok(error instanceof SmsReportSignatureError, String(message['SubscribeURL']));
    }
    const unsubscribe = signer.sign(
      { ...confirmation, Type: 'UnsubscribeConfirmation' },
      certUrlOf(),
    );
    assert.deepEqual(await sms.report(callOf(unsubscribe)), []);
    assert.equal(api.requests().length, after);
  });

  test('[sms-t1020] only the regional endpoints of Amazon SNS are called', async () => {
    const sms = attached();
    const probe = LocalAws.last;
    assert.ok(probe !== undefined);
    for (const url of [
      'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-f3ecfb7224c7233fe7bb5f59f96de52f.pem',
      'https://sns.us-gov-west-1.amazonaws.com/x.pem',
      'https://sns.cn-north-1.amazonaws.com.cn/x.pem',
    ]) {
      assert.equal(probe.isAllowed(url), true, url);
    }
    const off = [
      'http://sns.us-east-1.amazonaws.com/x.pem',
      'https://sns.us-east-1.amazonaws.com:8443/x.pem',
      'https://sns.us-east-1.amazonaws.com.velo.example/x.pem',
      'https://velo-sns.us-east-1.amazonaws.com/x.pem',
      'https://sns.amazonaws.com/x.pem',
      'https://velo.s3.amazonaws.com/x.pem',
      'https://169.254.169.254/latest/meta-data/x.pem',
    ];
    const before = api.requests().length;
    for (const url of off) {
      assert.equal(probe.isAllowed(url), false, url);
      // A message that names one is refused before anything is fetched.
      const error = await testTool.rejectionOf(
        sms.report(callOf(signer.sign(notificationOf(eventOf()), url))),
      );
      assert.ok(error instanceof SmsReportSignatureError, url);
    }
    // Credentials in the address of the fake are refused too.
    const withUser = certUrlOf().replace('://', '://user:password@');
    const error = await testTool.rejectionOf(
      sms.report(callOf(signer.sign(notificationOf(eventOf()), withUser))),
    );
    assert.ok(error instanceof SmsReportSignatureError);
    assert.equal(api.requests().length, before);
  });
});
