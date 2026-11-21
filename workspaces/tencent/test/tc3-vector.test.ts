import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { tencentCloudSigner } from '@leyyo/http-signers';

// A fixed vector of the TC3-HMAC-SHA256 signature of SendSms, taken from the Tencent Cloud SDK
// before the driver dropped it: `Sign.sign3` of tencentcloud-sdk-nodejs-common 4.1.220 (the
// common package of tencentcloud-sdk-nodejs-sms 4.1.306), called on 2026-11-21 with the request,
// the key and the time below (`method: 'POST'`, `url: 'https://sms.tencentcloudapi.com/'`,
// `headers: { 'Content-Type': 'application/json' }`, `service: 'sms'`). The signer of
// @leyyo/http-signers gave the identical header then; this test keeps it so.

/** The SDK's Authorization for the request below. */
const SDK_AUTHORIZATION =
  'TC3-HMAC-SHA256 Credential=AKIDvelo/2025-11-21/sms/tc3_request, SignedHeaders=content-type;host, Signature=4568e7df1b38dee0c6a186b9e183f5cdf745a185b20aa89de6727aa63238231c';

/** The body of the request, as the SDK and `HttpClient` encode it. */
const BODY =
  '{"PhoneNumberSet":["+447700900123"],"SmsSdkAppId":"1400006666","TemplateId":"1234567","TemplateParamSet":["4821"]}';

/** 2025-11-21T12:00:00Z, in seconds. */
const TIMESTAMP = 1_763_726_400;

describe('[5.1] the TC3 signature', () => {
  test('[5.1.1] tencentCloudSigner gives the Authorization of the Tencent Cloud SDK', async () => {
    const signer = tencentCloudSigner({
      secretId: 'AKIDvelo',
      secretKey: 'velo-secret',
      service: 'sms',
      action: 'SendSms',
      version: '2021-01-11',
      region: 'ap-singapore',
      now: () => TIMESTAMP * 1000,
    });
    const headers = await signer({
      method: 'POST',
      url: 'https://sms.tencentcloudapi.com/',
      headers: { 'Content-Type': 'application/json' },
      body: new TextEncoder().encode(BODY),
      isStreamBody: false,
    });
    assert.equal(headers['Authorization'], SDK_AUTHORIZATION);
    assert.equal(headers['X-TC-Timestamp'], String(TIMESTAMP));
    assert.equal(headers['X-TC-Action'], 'SendSms');
    assert.equal(headers['X-TC-Version'], '2021-01-11');
    assert.equal(headers['X-TC-Region'], 'ap-singapore');
  });
});
