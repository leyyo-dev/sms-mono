import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHash, createHmac } from 'node:crypto';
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
  SMS_YANDEX_BASE_URL,
  SMS_YANDEX_CONFIG,
  SMS_YANDEX_MAX_TEXT,
  SMS_YANDEX_REGION,
  SmsYandex,
  SmsYandexConfig,
  type SmsYandexOptions,
} from '@leyyo/sms-yandex';
import type { TestHttpReply } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, formOf, IAM_TOKEN, KEYS, NUMBERS, sentOf } from './yandex-api.ts';

const [FIRST, SECOND] = NUMBERS;

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Yandex connection to the fake, open; with the IAM token unless `options` authorize. */
async function connected(options: Partial<SmsYandexOptions> = {}): Promise<SmsYandex> {
  attachFetch();
  const hasAuth =
    options.tokenProvider !== undefined ||
    options.accessKeyId !== undefined ||
    options.secretAccessKey !== undefined;
  const sms = SmsYandex.configure({
    ...(hasAuth ? {} : { iamToken: IAM_TOKEN }),
    baseUrl: api.url(),
    from: 'Velo',
    ...options,
  }).attach();
  await sms.connect();
  return sms;
}

/** The SHA-256 of a text, in hex. */
function sha256Of(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** The HMAC-SHA256 of a text. */
function hmacOf(key: string | Buffer, text: string): Buffer {
  return createHmac('sha256', key).update(text).digest();
}

describe('the request', () => {
  test('[sms-t1026] one Publish per recipient as a form answered in JSON, the IAM token as Bearer; the sender name as an attribute, the ids', async () => {
    const before = api.requests().length;
    const sms = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send({
      to: [FIRST, SECOND],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.method, 'POST');
      assert.equal(request.path, '/');
      assert.equal(request.url, '/');
      assert.equal(request.headers.authorization, `Bearer ${IAM_TOKEN}`);
      assert.equal(
        request.headers['content-type'],
        'application/x-www-form-urlencoded; charset=utf-8',
      );
      assert.equal(request.headers['correlation-id'], undefined);
    }
    const forms = requests.map((r) => formOf(r));
    testMatch.same(
      [...forms].sort((a, b) => String(a['PhoneNumber']).localeCompare(String(b['PhoneNumber']))),
      [FIRST, SECOND].map((to) => ({
        Action: 'Publish',
        ResponseFormat: 'JSON',
        PhoneNumber: to,
        Message: 'Your bike waits at the branch.',
        'MessageAttributes.entry.1.key': 'AWS.SNS.SMS.SenderID',
        'MessageAttributes.entry.1.value': '{"DataType":"String","StringValue":"Velo"}',
      })),
    );
    testMatch.same(sent.accepted, [FIRST, SECOND]);
    assert.ok(sent.results.every((r) => /^0{8}-0{4}-4000-8000-\d{12}$/.test(r.messageId ?? '')));
  });

  test('[sms-t1027] a token provider of the options gives the token of every call', async () => {
    let calls = 0;
    const sms = await connected({
      tokenProvider: () => {
        calls++;
        return `token-${String(calls)}`;
      },
    });
    const before = api.requests().length;
    await sms.send({ to: FIRST, text: 'Hi' });
    await sms.send({ to: FIRST, text: 'Hi' });
    const tokens = api
      .requests()
      .slice(before)
      .map((r) => r.headers.authorization);
    assert.equal(tokens.length, 2);
    assert.ok(tokens.every((t) => /^Bearer token-\d+$/.test(t ?? '')));
    assert.notEqual(tokens[0], tokens[1]);
  });

  test('[sms-t1028] a static access key signs the form with AWS Signature V4 for ru-central1 and sns; the signature is the one of the request as sent', async () => {
    const sms = await connected({ ...KEYS });
    const before = api.requests().length;
    await sms.send({ to: FIRST, text: 'Привет' });
    const [request] = api.requests().slice(before);
    assert.ok(request !== undefined);
    const authorization = request.headers.authorization ?? '';
    const parts =
      /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(
        authorization,
      );
    assert.ok(parts !== null, authorization);
    const [, keyId = '', date = '', region = '', service = '', signed = '', signature] = parts;
    assert.equal(keyId, KEYS.accessKeyId);
    assert.equal(region, SMS_YANDEX_REGION);
    assert.equal(service, 'sns');
    const names = signed.split(';');
    assert.ok(names.includes('host'));
    assert.ok(names.includes('content-type'));
    assert.ok(names.includes('x-amz-date'));
    const amzDate = String(request.headers['x-amz-date']);
    assert.ok(amzDate.startsWith(date));
    // The signature again, from the request the server got.
    const canonical = [
      'POST',
      '/',
      '',
      ...names.map((name) => `${name}:${String(request.headers[name]).trim()}`),
      '',
      signed,
      sha256Of(request.text),
    ].join('\n');
    const scope = `${date}/${region}/${service}/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Of(canonical)].join('\n');
    const key = [date, region, service, 'aws4_request'].reduce<string | Buffer>(
      (k, text) => hmacOf(k, text),
      `AWS4${KEYS.secretAccessKey}`,
    );
    assert.equal(hmacOf(key, toSign).toString('hex'), signature);
    assert.equal(formOf(request)['Message'], 'Привет');
    // Another region of the options is the one signed for.
    const other = SmsYandex.named('other-region')
      .configure({ ...KEYS, region: 'velo-region-1', baseUrl: api.url() })
      .attach();
    await other.connect();
    await other.send({ to: FIRST, text: 'Hi' });
    assert.match(api.requests().at(-1)?.headers.authorization ?? '', /\/velo-region-1\/sns\//);
  });

  test('[sms-t1029] no credential, several of them or half a key stop the connect', async () => {
    attachFetch();
    const cases: [string, Partial<SmsYandexOptions>, string][] = [
      ['none', {}, 'leyyo.sms.yandex.missing-credentials'],
      ['blank', { iamToken: ' ' }, 'leyyo.sms.yandex.missing-credentials'],
      ['both', { iamToken: IAM_TOKEN, ...KEYS }, 'leyyo.sms.yandex.repeated-credential'],
      [
        'two-tokens',
        { iamToken: IAM_TOKEN, tokenProvider: () => IAM_TOKEN },
        'leyyo.sms.yandex.repeated-credential',
      ],
      ['half', { accessKeyId: KEYS.accessKeyId }, 'leyyo.sms.yandex.incomplete-access-key'],
    ];
    for (const [name, options, code] of cases) {
      const sms = SmsYandex.named(name)
        .configure({ ...options, baseUrl: api.url() })
        .attach();
      assert.equal(await testTool.rejectionCodeOf(sms.connect()), code, name);
    }
  });

  test('[sms-t1030] refused before the call: a template, a long text, a send time, a validity, a number outside Russia, a phone number as sender', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, Parameters<SmsYandex['send']>[0]][] = [
      ['template', { to: FIRST, template: { id: 'rental-ready' } }],
      ['text', { to: FIRST, text: 'a'.repeat(SMS_YANDEX_MAX_TEXT + 1) }],
      ['send-at', { to: FIRST, text: 'Hi', sendAt: new Date(Date.now() + 60_000) }],
      ['validity', { to: FIRST, text: 'Hi', validityMs: 3_600_000 }],
      ['to', { to: [FIRST, '+447700900123'], text: 'Hi' }],
      ['from', { to: FIRST, text: 'Hi', from: '+70000000009' }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    // The longest text goes.
    await sms.send({ to: FIRST, text: 'a'.repeat(SMS_YANDEX_MAX_TEXT) });
  });

  test('[sms-t1031] the SMS type of the options is an attribute; without a sender and a type no attribute is sent', async () => {
    const typed = await connected({ smsType: 'Transactional' });
    await typed.send({ to: FIRST, text: 'Your code is 4821.' });
    const withBoth = api.requests().at(-1);
    assert.ok(withBoth !== undefined);
    testMatch.same(formOf(withBoth), {
      Action: 'Publish',
      ResponseFormat: 'JSON',
      PhoneNumber: FIRST,
      Message: 'Your code is 4821.',
      'MessageAttributes.entry.1.key': 'AWS.SNS.SMS.SenderID',
      'MessageAttributes.entry.1.value': '{"DataType":"String","StringValue":"Velo"}',
      'MessageAttributes.entry.2.key': 'AWS.SNS.SMS.SMSType',
      'MessageAttributes.entry.2.value': '{"DataType":"String","StringValue":"Transactional"}',
    });
    const bare = SmsYandex.named('bare')
      .configure({ iamToken: IAM_TOKEN, baseUrl: api.url() })
      .attach();
    await bare.connect();
    await bare.send({ to: FIRST, text: 'Hi' });
    const withNone = api.requests().at(-1);
    assert.ok(withNone !== undefined);
    testMatch.same(formOf(withNone), {
      Action: 'Publish',
      ResponseFormat: 'JSON',
      PhoneNumber: FIRST,
      Message: 'Hi',
    });
  });

  test('[sms-t1032] the MessageId is read at the top of the answer, inside its result or from XML; a 200 without one is a provider error', async () => {
    const sms = await connected();
    const xml =
      '<?xml version="1.0" encoding="UTF-8"?><PublishResponse><PublishResult><MessageId>m-xml</MessageId></PublishResult></PublishResponse>';
    const cases: [TestHttpReply, string][] = [
      [{ status: 200, body: { MessageId: 'm-top' } }, 'm-top'],
      [{ status: 200, body: { PublishResult: { MessageId: 'm-result' } } }, 'm-result'],
      [
        { status: 200, body: { PublishResponse: { PublishResult: { MessageId: 'm-deep' } } } },
        'm-deep',
      ],
      [{ status: 200, body: xml }, 'm-xml'],
    ];
    for (const [reply, id] of cases) {
      api.next.push(reply);
      const sent = await sms.send({ to: FIRST, text: 'Hi' });
      assert.equal(sent.accepted.length, 1, JSON.stringify(reply.body));
      assert.equal(sent.results[0]?.messageId, id, JSON.stringify(reply.body));
    }
    for (const body of [{ ResponseMetadata: { RequestId: 'r-1' } }, '']) {
      api.next.push({ status: 200, body });
      await assert.rejects(sms.send({ to: FIRST, text: 'Hi' }), SmsProviderError);
    }
  });
});

describe('errors', () => {
  test('[sms-t1033] the extended code first, then the code, then the status', async () => {
    const sms = await connected();
    const cases: [TestHttpReply, SmsErrorClass][] = [
      [errorOf(400, 'InvalidParameter', 'InvalidParameter'), SmsRejectedError],
      [errorOf(400, 'InvalidParameter', 'InvalidAttribute'), SmsRejectedError],
      [errorOf(400, 'InvalidParameter', 'InvalidMessageAttribute'), SmsRejectedError],
      [errorOf(400, 'InvalidParameter', 'MessageLimitExceeded'), SmsRejectedError],
      [errorOf(400, 'InvalidParameter', 'SMSBodyWithMixedWords'), SmsRejectedError],
      [errorOf(400, 'UserError', 'SMSSandboxNumberNotVerified'), SmsRejectedError],
      [errorOf(400, 'UserError', 'InvalidPhoneNumberRegion'), SmsInvalidNumberError],
      [errorOf(400, 'UserError', 'WrongSMSChannelState'), SmsAuthenticationError],
      [errorOf(400, 'UserError', 'SMSChannelIsBanned'), SmsAuthenticationError],
      [errorOf(404, 'NotFound', 'SMSChannelNotFound'), SmsAuthenticationError],
      [errorOf(403, 'AuthorizationError', 'NoCredentials'), SmsAuthenticationError],
      [errorOf(403, 'AuthorizationError', 'Unauthenticated'), SmsAuthenticationError],
      [errorOf(403, 'AuthorizationError', 'Unauthorized'), SmsAuthenticationError],
      [errorOf(404, 'NotFound', 'AccountNotFound'), SmsAuthenticationError],
      [errorOf(404, 'NotFound', 'FolderNotFound'), SmsAuthenticationError],
      [errorOf(429, 'ThrottlingException', 'TooManyRequests'), SmsQuotaError],
      // The code alone.
      [errorOf(400, 'UserError'), SmsRejectedError],
      [errorOf(400, 'AuthorizationError'), SmsAuthenticationError],
      [errorOf(400, 'ThrottlingException'), SmsQuotaError],
      // An unknown code: the status.
      [errorOf(404, 'NotFound', 'Unheard'), SmsRejectedError],
      [{ status: 401, body: '' }, SmsAuthenticationError],
      [{ status: 429, body: '' }, SmsQuotaError],
      [{ status: 500, body: '' }, SmsProviderError],
      [{ status: 503, body: '' }, SmsUnavailableError],
      [{ status: 504, body: '' }, SmsTimeoutError],
    ];
    for (const [reply, cls] of cases) {
      api.next.push(reply);
      const e = await testTool.rejectionOf(sms.send({ to: FIRST, text: 'Hi' }));
      assert.ok(e instanceof cls, `${JSON.stringify(reply.body)}: ${String(e)}`);
    }
  });

  test('[sms-t1034] the extended code is the reason, of an XML answer its code; a number the sandbox refuses is a refused result; a server nothing listens on is unavailable', async () => {
    const sms = await connected();
    api.next.push(errorOf(429, 'ThrottlingException', 'TooManyRequests'));
    const quota = await testTool.rejectionOf(sms.send({ to: FIRST, text: 'Hi' }));
    assert.ok(quota instanceof SmsQuotaError);
    assert.equal(quota.params['reason'], 'TooManyRequests');
    api.next.push({
      status: 403,
      body: '<?xml version="1.0" encoding="UTF-8"?><ErrorResponseXML><RequestId>r-1</RequestId><Error><Code>AuthorizationError</Code><Message>fake</Message></Error></ErrorResponseXML>',
    });
    const denied = await testTool.rejectionOf(sms.send({ to: FIRST, text: 'Hi' }));
    assert.ok(denied instanceof SmsAuthenticationError);
    assert.equal(denied.params['reason'], 'AuthorizationError');
    api.next.push(errorOf(400, 'UserError', 'SMSSandboxNumberNotVerified'));
    const sent = await sms.send({ to: [FIRST, SECOND], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    assert.equal(sent.results.find((r) => !r.isAccepted)?.reason, 'SMSSandboxNumberNotVerified');
    const nowhere = SmsYandex.named('nowhere')
      .configure({ iamToken: IAM_TOKEN, baseUrl: 'http://127.0.0.1:9' })
      .attach();
    await nowhere.connect();
    await assert.rejects(nowhere.send({ to: FIRST, text: 'Hi' }), SmsUnavailableError);
  });
});

describe('package', () => {
  test('[sms-t1035] the config and the constants; the driver reads no delivery reports', async () => {
    assert.equal(SMS_YANDEX_CONFIG, 'leyyo.sms.yandex.SmsYandexConfig');
    assert.equal(SMS_YANDEX_BASE_URL, 'https://notifications.yandexcloud.net');
    assert.equal(SMS_YANDEX_REGION, 'ru-central1');
    assert.equal(SMS_YANDEX_MAX_TEXT, 1600);
    assert.equal(typeof SmsYandexConfig, 'function');
    const sms = await connected();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ headers: {}, body: '{}' })),
      'leyyo.sms.report.unsupported',
    );
  });
});
