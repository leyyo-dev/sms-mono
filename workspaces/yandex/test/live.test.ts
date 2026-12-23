import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_YANDEX_CONFIG, SmsYandex } from '@leyyo/sms-yandex';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Yandex Cloud Notification Service when the account and the recipient
// are set: SMS_YANDEX_ACCESS_KEY_ID with SMS_YANDEX_SECRET_ACCESS_KEY (or SMS_YANDEX_IAM_TOKEN)
// and SMS_YANDEX_TEST_TO, a Russian number (a verified test number while the channel is in the
// sandbox). Skipped otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_YANDEX');
const hasKey = env['accessKeyId'] !== undefined && env['secretAccessKey'] !== undefined;
const isSet = (hasKey || env['iamToken'] !== undefined) && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-yandex',
    target: 'Yandex Cloud Notification Service',
    kind: 'account',
  });
  test('[sms-t1025] sends one real SMS through Yandex Cloud and answers its message id', async () => {
    attachFetch();
    const sms = SmsYandex.configure(SMS_YANDEX_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-yandex live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.results[0]?.messageId, undefined);
    } finally {
      await sms.close();
    }
  }, 60_000);
});
