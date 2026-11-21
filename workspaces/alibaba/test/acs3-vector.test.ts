import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { alibabaCloudSigner } from '@leyyo/http-signers';

// A fixed vector of the ACS3-HMAC-SHA256 signature of SendSms with a form body, taken from
// Alibaba's own SDK: `getAuthorization` of @alicloud/openapi-util 0.3.3 (what
// @alicloud/openapi-client calls for the signature V3), run on 2026-11-22 with the headers below
// and the SHA-256 of the body, as the SDK's client builds them for a form body. alibabaCloudSigner
// of @leyyo/http-signers must give the identical header.

/** The form body of the request. */
const BODY =
  'PhoneNumbers=8613800000000&SignName=Velo&TemplateCode=SMS_154950909&TemplateParam=%7B%22code%22%3A%224821%22%7D';

/** The SDK's `x-acs-content-sha256` of the body. */
const SDK_HASH = '0a7e11edf7450535bcb34e8e6853136b9bbb03c9a2b9d94587c550d351c5b838';

/** The SDK's Authorization for the request. */
const SDK_AUTHORIZATION =
  'ACS3-HMAC-SHA256 Credential=LTAI5tVelo,SignedHeaders=content-type;host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=7c0344b18e274275da12777b0ee3e9f85ac8cb1512e4389237f24306be1433ab';

describe('[5.1] the ACS3 signature', () => {
  test('[5.1.1] alibabaCloudSigner gives the Authorization of the Alibaba Cloud SDK', async () => {
    const signer = alibabaCloudSigner({
      accessKeyId: 'LTAI5tVelo',
      accessKeySecret: 'velo-access-key-secret',
      action: 'SendSms',
      version: '2017-05-25',
      now: () => Date.UTC(2025, 10, 21, 12, 0, 0),
      nonce: () => '3156853299f313e23d1673dc12e1703d',
    });
    const headers = await signer({
      method: 'POST',
      url: 'https://dysmsapi.aliyuncs.com/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new TextEncoder().encode(BODY),
      isStreamBody: false,
    });
    assert.equal(headers['x-acs-date'], '2025-11-21T12:00:00Z');
    assert.equal(headers['x-acs-content-sha256'], SDK_HASH);
    assert.equal(headers['Authorization'], SDK_AUTHORIZATION);
  });
});
