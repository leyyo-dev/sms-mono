import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_HUAWEI_CONFIG, SmsHuawei } from '@leyyo/sms-huawei';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Huawei Cloud MSGSMS when the application, its address, the channel
// number, a template and the recipient are all set: SMS_HUAWEI_APP_KEY, SMS_HUAWEI_APP_SECRET,
// SMS_HUAWEI_BASE_URL, SMS_HUAWEI_CHANNEL, SMS_HUAWEI_TEST_TEMPLATE_ID (an approved template; its
// variables in SMS_HUAWEI_TEST_TEMPLATE_PARAMS, comma-separated, for ${1}, ${2}, ...) and
// SMS_HUAWEI_TEST_TO. Skipped otherwise. It prints nothing: no secret, no number. It is also the
// check of the PasswordDigest form (docs/design.md): E000105 means Huawei wants the other form.
const env = testTool.envOf('SMS_HUAWEI');
const isSet = ['appKey', 'appSecret', 'baseUrl', 'channel', 'testTemplateId', 'testTo'].every(
  (key) => env[key] !== undefined,
);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-huawei',
    target: 'Huawei Cloud Message & SMS (batchSendSms)',
    kind: 'account',
  });
  test('[sms-t138] sends one template through Huawei Cloud MSGSMS and answers its message id', async () => {
    attachFetch();
    const sms = SmsHuawei.configure(SMS_HUAWEI_CONFIG).attach();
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
