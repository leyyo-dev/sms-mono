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
  SmsUnavailableError,
  smses,
  type SmsErrorClass,
  type SmsMessage,
} from '@leyyo/sms';
import {
  SMS_ALIBABA_BASE_URL,
  SMS_ALIBABA_CONFIG,
  SMS_ALIBABA_FRANKFURT_BASE_URL,
  SMS_ALIBABA_JAKARTA_BASE_URL,
  SMS_ALIBABA_SINGAPORE_BASE_URL,
  SmsAlibaba,
  SmsAlibabaConfig,
  type SmsAlibabaOptions,
} from '@leyyo/sms-alibaba';
import { rpcSignature } from '../src/rpc-signature.ts';
import { attachFetch, useFakeApi } from './fake-api.ts';
import {
  codeOf,
  errorOf,
  isSigned,
  KEYS,
  paramsOf,
  responseCodeOf,
  sentOf,
} from './alibaba-api.ts';

const api = useFakeApi((request) => sentOf(request, api.delivered, '2'));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** An Alibaba Cloud SMS connection to the fake, open. */
async function connected(
  extra: Partial<SmsAlibabaOptions> = {},
  name = 'main',
): Promise<SmsAlibaba> {
  attachFetch();
  const sms = SmsAlibaba.named(name)
    .configure({
      ...KEYS,
      baseUrl: api.url(),
      signName: 'Velo',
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
  template: { id: 'SMS_154950909', data: { code: '4821', branch: 'Kadıköy' } },
  reference: 'R-1001',
  tags: ['rental'],
};

describe('[3.1] the request', () => {
  test('[3.1.1] a template goes as one signed SendSms to every number; BizId is the id', async () => {
    const before = api.requests().length;
    const sms = await connected({ regionId: 'ap-southeast-1', smsUpExtendCode: '90999' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await sms.send(TEMPLATED);
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/');
    assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['correlation-id'], undefined);
    assert.ok(isSigned(request), 'the signature is right');
    const { Signature, SignatureNonce, Timestamp, ...params } = paramsOf(request);
    assert.ok(Signature !== undefined && SignatureNonce !== undefined);
    assert.match(Timestamp ?? '', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    testMatch.same(params, {
      Action: 'SendSms',
      Version: '2017-05-25',
      Format: 'JSON',
      AccessKeyId: KEYS.accessKeyId,
      SignatureMethod: 'HMAC-SHA1',
      SignatureVersion: '1.0',
      RegionId: 'ap-southeast-1',
      // Without the +.
      PhoneNumbers: '12025550142,447700900123',
      SignName: 'Velo',
      TemplateCode: 'SMS_154950909',
      TemplateParam: '{"code":"4821","branch":"Kadıköy"}',
      SmsUpExtendCode: '90999',
      OutId: 'R-1001',
    });
    assert.equal(sent.messageId, `900619746936498${String(api.delivered)}^0`);
    testMatch.same(sent.accepted, ['+12025550142', '+447700900123']);
  });

  test('[3.1.2] a text goes as SendMessageToGlobe, one number per call, with its parts', async () => {
    const before = api.requests().length;
    const sms = await connected({ messageType: 'NOTIFY' });
    const sent = await sms.send({
      from: '+12025550100',
      to: ['+12025550142', '+15145550142'],
      text: 'Your bike waits at the branch.',
      validityMs: 90_500,
      reference: 'R-1001',
      tags: ['rental'],
    });
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    assert.ok(requests.every((r) => isSigned(r)));
    const forms = requests
      .map((r) => paramsOf(r))
      .sort((a, b) => (a['To'] ?? '').localeCompare(b['To'] ?? ''));
    const { Signature, SignatureNonce, Timestamp, ...first } = forms[0] ?? {};
    assert.ok(Signature !== undefined && SignatureNonce !== undefined && Timestamp !== undefined);
    testMatch.same(first, {
      Action: 'SendMessageToGlobe',
      Version: '2018-05-01',
      Format: 'JSON',
      AccessKeyId: KEYS.accessKeyId,
      SignatureMethod: 'HMAC-SHA1',
      SignatureVersion: '1.0',
      To: '12025550142',
      // A number without its +.
      From: '12025550100',
      Message: 'Your bike waits at the branch.',
      Type: 'NOTIFY',
      TaskId: 'R-1001',
      // Seconds, rounded up.
      ValidityPeriod: '91',
    });
    testMatch.same([...sent.accepted].sort(), ['+12025550142', '+15145550142']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('10080303')));
    assert.equal(sent.messageId, sent.results[0]?.messageId);
  });

  test('[3.1.3] refused before the call', async () => {
    const sms = await connected({ signName: undefined });
    const before = api.requests().length;
    const many = Array.from(
      { length: 1001 },
      (_v, index) => `+1202555${String(index).padStart(4, '0')}`,
    );
    const later = new Date(Date.now() + 3_600_000);
    const cases: [string, SmsMessage][] = [
      // A template without a signature.
      ['from', TEMPLATED],
      // A text to the Chinese mainland.
      ['to', { to: ['+12025550142', '+8610000000000'], text: 'Hi' }],
      ['send-at', { to: '+12025550142', text: 'Hi', sendAt: later }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    const signed = await connected({ signName: 'Velo' }, 'signed');
    const templated: [string, SmsMessage][] = [
      ['to', { ...TEMPLATED, to: many }],
      ['send-at', { ...TEMPLATED, sendAt: later }],
      ['validity', { ...TEMPLATED, validityMs: 60_000 }],
    ];
    for (const [field, message] of templated) {
      const e = await testTool.rejectionOf(signed.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[3.1.4] a template to the Chinese mainland keeps its 86; a template without data has no TemplateParam', async () => {
    const sms = await connected();
    const before = api.requests().length;
    await sms.send({ to: '+8610000000000', template: { id: 'SMS_1' } });
    const [request] = api.requests().slice(before);
    assert.ok(request !== undefined);
    const params = paramsOf(request);
    assert.equal(params['PhoneNumbers'], '8610000000000');
    assert.equal(params['TemplateParam'], undefined);
    assert.equal(params['OutId'], undefined);
  });

  test('[3.1.5] a number Alibaba refuses in a text is a refused result; the others are sent', async () => {
    const sms = await connected();
    api.next.push(responseCodeOf('MOBILE_NUMBER_ILLEGAL'));
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    assert.equal(sent.accepted.length, 1);
    assert.equal(sent.refused.length, 1);
    testMatch.like(
      sent.results.find((r) => !r.isAccepted),
      { reason: 'SmsInvalidNumberError' },
    );
  });
});

describe('[3.2] errors', () => {
  test('[3.2.1] the codes of an answer of 200: isv. and isp. alike, then their start', async () => {
    const sms = await connected();
    const cases: [string, SmsErrorClass][] = [
      ['isv.SMS_SIGNATURE_ILLEGAL', SmsAuthenticationError],
      ['isv.SIGN_STATE_ILLEGAL', SmsAuthenticationError],
      ['isp.RAM_PERMISSION_DENY', SmsAuthenticationError],
      ['isv.PRODUCT_UN_SUBSCRIPT', SmsAuthenticationError],
      ['isv.ACCOUNT_ABNORMAL', SmsAuthenticationError],
      ['isv.BUSINESS_LIMIT_CONTROL', SmsQuotaError],
      ['isv.DAY_LIMIT_CONTROL', SmsQuotaError],
      ['isv.AMOUNT_NOT_ENOUGH', SmsQuotaError],
      ['isv.OUT_OF_SERVICE', SmsQuotaError],
      ['isv.MOBILE_NUMBER_ILLEGAL', SmsInvalidNumberError],
      ['isv.BLACK_KEY_CONTROL_LIMIT', SmsRejectedError],
      ['isv.CUSTOMER_REFUSED', SmsRejectedError],
      ['isv.SMS_TEMPLATE_ILLEGAL', SmsRejectedError],
      ['isv.SMS_CONTENT_ILLEGAL', SmsRejectedError],
      // An unknown mistake of the caller, and of the platform.
      ['isv.SOMETHING_NEW', SmsRejectedError],
      ['isp.GATEWAY_ERROR', SmsUnavailableError],
      ['isp.SYSTEM_ERROR', SmsProviderError],
      ['isp.SOMETHING_NEW', SmsProviderError],
    ];
    for (const [code, cls] of cases) {
      api.next.push(codeOf(code));
      const e = await testTool.rejectionOf(sms.send(TEMPLATED));
      assert.ok(e instanceof cls, `${code}: ${String(e)}`);
    }
    const globe: [string, SmsErrorClass][] = [
      ['INVALID_SENDERID', SmsAuthenticationError],
      ['REJECTED_SENDERID_NOT_AVAILABLE', SmsAuthenticationError],
      ['IMDA_COMPANY_REQUIRE_LOA', SmsAuthenticationError],
      ['QPS_LIMIT_CONTROL', SmsQuotaError],
      ['FREQUENCY_LIMIT_DAY', SmsQuotaError],
      ['COUNTRY_TRAFFIC_LIMIT', SmsQuotaError],
      ['NOT_SUPPORTED_COUNTRY', SmsInvalidNumberError],
      ['SMS_SECURITY_INTERCEPTED', SmsRejectedError],
      ['LENGTH_LIMIT', SmsRejectedError],
      ['SYSTEM_ERROR', SmsProviderError],
      ['SOMETHING_NEW', SmsProviderError],
    ];
    for (const [code, cls] of globe) {
      api.next.push(responseCodeOf(code));
      const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof cls, `${code}: ${String(e)}`);
    }
  });

  test('[3.2.2] the gateway codes first, then the status', async () => {
    const sms = await connected();
    const cases: [number, string, SmsErrorClass][] = [
      [404, 'InvalidAccessKeyId.NotFound', SmsAuthenticationError],
      [400, 'SignatureDoesNotMatch', SmsAuthenticationError],
      [403, 'Forbidden.RAM', SmsAuthenticationError],
      [400, 'Throttling.User', SmsQuotaError],
      [400, 'isv.MOBILE_NUMBER_ILLEGAL', SmsInvalidNumberError],
      [400, 'MissingPhoneNumbers', SmsRejectedError],
      [500, 'InternalError', SmsProviderError],
      [503, 'ServiceUnavailable', SmsUnavailableError],
      [502, 'Bad', SmsUnavailableError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(sms.send(TEMPLATED));
      assert.ok(e instanceof cls, `${String(status)} ${code}: ${String(e)}`);
    }
    api.next.push({ body: { Code: 'OK', RequestId: 'A1' } });
    await assert.rejects(sms.send(TEMPLATED), SmsProviderError);
    api.next.push({ body: { ResponseCode: 'OK', RequestId: 'A1' } });
    await assert.rejects(sms.send({ to: '+12025550142', text: 'Hi' }), SmsProviderError);
  });

  test('[3.2.3] a server nothing listens on fails the send as unavailable', async () => {
    const sms = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(sms.send(TEMPLATED), SmsUnavailableError);
  });
});

describe('[3.3] package', () => {
  test('[3.3.1] the config, the addresses and the signature', () => {
    assert.equal(SMS_ALIBABA_CONFIG, 'leyyo.sms.alibaba.SmsAlibabaConfig');
    assert.equal(SMS_ALIBABA_BASE_URL, 'https://dysmsapi.aliyuncs.com/');
    assert.equal(SMS_ALIBABA_SINGAPORE_BASE_URL, 'https://dysmsapi.ap-southeast-1.aliyuncs.com/');
    assert.equal(SMS_ALIBABA_JAKARTA_BASE_URL, 'https://dysmsapi.ap-southeast-5.aliyuncs.com/');
    assert.equal(SMS_ALIBABA_FRANKFURT_BASE_URL, 'https://dysmsapi.eu-central-1.aliyuncs.com/');
    assert.equal(typeof SmsAlibabaConfig, 'function');
    // RFC 3986: a space is %20, `*` and `'` are encoded.
    assert.equal(rpcSignature.encode("a b*'~"), 'a%20b%2A%27~');
  });

  test('[3.3.2] the config reads SMS_ALIBABA_*', () => {
    vi.stubEnv('SMS_ALIBABA_ACCESS_KEY_ID', KEYS.accessKeyId);
    vi.stubEnv('SMS_ALIBABA_ACCESS_KEY_SECRET', KEYS.accessKeySecret);
    vi.stubEnv('SMS_ALIBABA_SIGN_NAME', 'Velo');
    vi.stubEnv('SMS_ALIBABA_MESSAGE_TYPE', 'OTP');
    vi.stubEnv('SMS_ALIBABA_CALL_TIMEOUT_MS', '5000');
    const sms = SmsAlibaba.configure(SMS_ALIBABA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    const options = sms.$leyyo.options();
    assert.equal(options.accessKeySecret, KEYS.accessKeySecret);
    testMatch.like(options, {
      accessKeyId: KEYS.accessKeyId,
      signName: 'Velo',
      messageType: 'OTP',
      callTimeoutMs: 5000,
    });
  });
});
