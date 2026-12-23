import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_TENCENT_CONFIG, SmsTencent } from '@leyyo/sms-tencent';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Tencent Cloud when the key, the region, the application, a template
// and the recipient are all set: SMS_TENCENT_SECRET_ID, SMS_TENCENT_SECRET_KEY,
// SMS_TENCENT_REGION, SMS_TENCENT_SMS_SDK_APP_ID, SMS_TENCENT_TEST_TEMPLATE_ID (an approved
// template; its variables in SMS_TENCENT_TEST_TEMPLATE_PARAMS, comma-separated, for {1}, {2}, ...)
// and SMS_TENCENT_TEST_TO; SMS_TENCENT_SIGN_NAME to the Chinese mainland, SMS_TENCENT_ENDPOINT for
// an international account. Skipped otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_TENCENT');
const isSet = ['secretId', 'secretKey', 'region', 'smsSdkAppId', 'testTemplateId', 'testTo'].every(
  (key) => env[key] !== undefined,
);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-tencent',
    target: 'Tencent Cloud SMS API 2021-01-11',
    kind: 'account',
  });
  test('[sms-t219] sends one template through Tencent Cloud SMS and answers its serial number', async () => {
    attachFetch();
    const sms = SmsTencent.configure(SMS_TENCENT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const values = env['testTemplateParams']?.split(',') ?? [];
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        template: {
          id: env['testTemplateId'] ?? '',
          data: Object.fromEntries(values.map((v, index) => [String(index + 1), v])),
        },
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
