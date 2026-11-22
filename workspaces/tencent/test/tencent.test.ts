import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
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
  SMS_TENCENT_CONFIG,
  SMS_TENCENT_ENDPOINT,
  SMS_TENCENT_INTL_ENDPOINT,
  SmsTencent,
  SmsTencentConfig,
  type SmsTencentOptions,
} from '@leyyo/sms-tencent';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, isSigned, KEYS, sentOf, statusOf } from './tencent-api.ts';

const api = useFakeApi((request) => sentOf(request, api.delivered, 2));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** A Tencent connection to the fake, open. */
async function connected(
  extra: Partial<SmsTencentOptions> = {},
  name = 'main',
): Promise<SmsTencent> {
  attachFetch();
  const sms = SmsTencent.named(name)
    .configure({
      ...KEYS,
      region: 'ap-singapore',
      endpoint: api.url(),
      from: 'Velo',
      ...extra,
    })
    .attach();
  await sms.connect();
  return sms;
}

/** A template message to two recipients. */
const TEMPLATED: SmsMessage = {
  to: ['+12025550142', '+447700900123'],
  template: { id: '1234567', data: { '2': '15', '1': '4821' } },
  reference: 'R-1001',
  tags: ['rental'],
};

describe('the request', () => {
  test('[sms-t221] signs SendSms with TC3 and sends the template to every number in one call', async () => {
    const before = api.requests().length;
    const sms = await connected({ signName: 'Velo', extendCode: '01' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send(TEMPLATED);
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/');
    assert.equal(request.headers['x-tc-action'], 'SendSms');
    assert.equal(request.headers['x-tc-version'], '2021-01-11');
    assert.equal(request.headers['x-tc-region'], 'ap-singapore');
    assert.match(String(request.headers['x-tc-timestamp']), /^\d+$/);
    assert.equal(request.headers['content-type'], 'application/json');
    assert.equal(request.headers['correlation-id'], undefined);
    assert.ok(isSigned(request), 'the TC3 signature is right');
    testMatch.same(request.body, {
      PhoneNumberSet: ['+12025550142', '+447700900123'],
      SmsSdkAppId: '1400006666',
      TemplateId: '1234567',
      SignName: 'Velo',
      // {1} and {2}, in their order.
      TemplateParamSet: ['4821', '15'],
      ExtendCode: '01',
      SessionContext: 'R-1001',
      SenderId: 'Velo',
    });
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('5000:')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[sms-t222] to the Chinese mainland: no sender id; a template without data has no params', async () => {
    const sms = await connected({ signName: 'Velo' });
    const before = api.requests().length;
    const sent = await sms.send({
      to: ['+8610000000000', '+8610000000001'],
      template: { id: '1234567' },
    });
    assert.equal(sent.accepted.length, 2);
    const [request] = api.requests().slice(before);
    testMatch.same(request?.body, {
      PhoneNumberSet: ['+8610000000000', '+8610000000001'],
      SmsSdkAppId: '1400006666',
      TemplateId: '1234567',
      SignName: 'Velo',
    });
  });

  test('[sms-t223] refused before the call', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: 201 },
      (_v, index) => `+1202555${String(index).padStart(4, '0')}`,
    );
    const template = { id: '1234567', data: { '1': '4821' } };
    const cases: [string, SmsMessage][] = [
      ['text', { to: '+12025550142', text: 'Hi' }],
      ['to', { to: many, template }],
      ['to', { to: ['+12025550142', '+8610000000000'], template }],
      ['from', { from: '+12025550100', to: '+12025550142', template }],
      ['from', { from: '12345', to: '+12025550142', template }],
      ['send-at', { to: '+12025550142', template, sendAt: new Date(Date.now() + 3_600_000) }],
      ['validity', { to: '+12025550142', template, validityMs: 60_000 }],
      ['reference', { to: '+12025550142', template, reference: 'x'.repeat(512) }],
      ['template', { to: '+12025550142', template: { id: '1', data: { code: '4821' } } }],
      ['template', { to: '+12025550142', template: { id: '1', data: { '1': 'a', '3': 'b' } } }],
      ['template', { to: '+12025550142', template: { id: '1', data: { '0': 'a' } } }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[sms-t224] a number Tencent refuses is a refused result with its code; the others are sent', async () => {
    const sms = await connected();
    api.next.push(statusOf('+447700900123', 'InvalidParameterValue.IncorrectPhoneNumber'));
    // The answer has only the refused number; the other one has no status.
    await assert.rejects(sms.send(TEMPLATED), SmsProviderError);
    const before = api.requests().length;
    api.next.push({
      body: {
        Response: {
          SendStatusSet: [
            { SerialNo: '5000:1', PhoneNumber: '+12025550142', Fee: 1, Code: 'Ok' },
            {
              SerialNo: '',
              PhoneNumber: '+447700900123',
              Fee: 0,
              Code: 'FailedOperation.PhoneNumberInBlacklist',
            },
          ],
          RequestId: 'req-mixed',
        },
      },
    });
    const sent = await sms.send(TEMPLATED);
    assert.equal(api.requests().length, before + 1);
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+447700900123']);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'FailedOperation.PhoneNumberInBlacklist' },
    );
  });
});

describe('errors', () => {
  test('[sms-t225] Response.Error: the exact codes, then their family', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['AuthFailure.SecretIdNotFound', SmsAuthenticationError],
      ['AuthFailure.SignatureFailure', SmsAuthenticationError],
      ['UnauthorizedOperation.SmsSdkAppIdVerifyFail', SmsAuthenticationError],
      ['UnauthorizedOperation.ServiceSuspendDueToArrears', SmsAuthenticationError],
      ['InvalidParameterValue.SdkAppIdNotExist', SmsAuthenticationError],
      ['UnsupportedOperation.UnsupportedRegion', SmsAuthenticationError],
      ['FailedOperation.SignatureIncorrectOrUnapproved', SmsAuthenticationError],
      ['FailedOperation.InsufficientBalanceInSmsPackage', SmsQuotaError],
      ['RequestLimitExceeded', SmsQuotaError],
      ['LimitExceeded.AppDailyLimit', SmsQuotaError],
      ['LimitExceeded.PhoneNumberCountLimit', SmsQuotaError],
      ['InvalidParameterValue.IncorrectPhoneNumber', SmsInvalidNumberError],
      ['LimitExceeded.AppCountryOrRegionInBlacklist', SmsInvalidNumberError],
      ['FailedOperation.TemplateIncorrectOrUnapproved', SmsRejectedError],
      ['FailedOperation.ContainSensitiveWord', SmsRejectedError],
      ['InvalidParameterValue.TemplateParameterLengthLimit', SmsRejectedError],
      ['MissingParameter.EmptyPhoneNumberSet', SmsRejectedError],
      ['UnsupportedOperation.ChineseMainlandTemplateToGlobalPhone', SmsRejectedError],
      ['InternalError.Timeout', SmsTimeoutError],
      ['InternalError.SendAndRecvFail', SmsUnavailableError],
      ['ResourceUnavailable', SmsUnavailableError],
      ['InternalError.OtherError', SmsProviderError],
      ['SomethingNew', SmsProviderError],
    ];
    for (const [code, cls] of cases) {
      api.next.push(errorOf(code));
      const e = await testTool.rejectionOf(sms.send(TEMPLATED));
      assert.ok(e instanceof cls, `${code}: ${String(e)}`);
    }
  });

  test('[sms-t226] every number refused: the class of the first code', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['LimitExceeded.PhoneNumberThirtySecondLimit', SmsQuotaError],
      ['FailedOperation.TemplateParamSetNotMatchApprovedTemplate', SmsRejectedError],
      ['FailedOperation.SignatureIncorrectOrUnapproved', SmsAuthenticationError],
      ['InvalidParameterValue.IncorrectPhoneNumber', SmsInvalidNumberError],
    ];
    for (const [code, cls] of cases) {
      api.next.push(statusOf('+12025550142', code));
      const e = await testTool.rejectionOf(
        sms.send({ to: '+12025550142', template: { id: '1234567' } }),
      );
      assert.ok(e instanceof cls, `${code}: ${String(e)}`);
      assert.equal(e.params['reason'], code);
    }
  });

  test('[sms-t227] statuses, a code under an error status, a server not reached, a send past its limit', async () => {
    const sms = await connected({ callTimeoutMs: 300 });
    api.next.push({ status: 503, body: 'Service Unavailable' });
    await assert.rejects(sms.send(TEMPLATED), SmsUnavailableError);
    // An error status with Tencent's body: its code wins over the status.
    api.next.push({ ...errorOf('RequestLimitExceeded'), status: 500 });
    await assert.rejects(sms.send(TEMPLATED), SmsQuotaError);
    api.next.push('hang');
    await assert.rejects(sms.send(TEMPLATED), SmsTimeoutError);
    api.next.push({ body: { Response: { RequestId: 'req-empty' } } });
    await assert.rejects(sms.send(TEMPLATED), SmsProviderError);
    const closed = await connected({ endpoint: 'http://127.0.0.1:9' }, 'closed');
    await assert.rejects(closed.send(TEMPLATED), SmsUnavailableError);
  });
});

describe('package', () => {
  test('[sms-t228] the config and the addresses', () => {
    assert.equal(SMS_TENCENT_CONFIG, 'leyyo.sms.tencent.SmsTencentConfig');
    assert.equal(SMS_TENCENT_ENDPOINT, 'https://sms.tencentcloudapi.com');
    assert.equal(SMS_TENCENT_INTL_ENDPOINT, 'https://sms.intl.tencentcloudapi.com');
    assert.equal(typeof SmsTencentConfig, 'function');
  });

  test('[sms-t229] the config reads SMS_TENCENT_*', () => {
    vi.stubEnv('SMS_TENCENT_SECRET_ID', KEYS.secretId);
    vi.stubEnv('SMS_TENCENT_SECRET_KEY', KEYS.secretKey);
    vi.stubEnv('SMS_TENCENT_REGION', 'ap-guangzhou');
    vi.stubEnv('SMS_TENCENT_SMS_SDK_APP_ID', KEYS.smsSdkAppId);
    vi.stubEnv('SMS_TENCENT_SIGN_NAME', 'Velo');
    const sms = SmsTencent.configure(SMS_TENCENT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    const options = sms.$leyyo.options();
    assert.equal(options.secretKey, KEYS.secretKey);
    testMatch.like(options, {
      region: 'ap-guangzhou',
      smsSdkAppId: '1400006666',
      signName: 'Velo',
    });
  });
});
