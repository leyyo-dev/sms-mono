import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_INFOBIP_CONFIG, SmsInfobip } from '@leyyo/sms-infobip';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Infobip when the account and the recipient are set:
// SMS_INFOBIP_BASE_URL, SMS_INFOBIP_API_KEY (or SMS_INFOBIP_USERNAME and SMS_INFOBIP_PASSWORD)
// and SMS_INFOBIP_TEST_TO (SMS_INFOBIP_FROM is optional). Skipped otherwise. It prints nothing:
// no secret, no number.
const env = testTool.envOf('SMS_INFOBIP');
const isSet =
  env['baseUrl'] !== undefined &&
  (env['apiKey'] !== undefined ||
    (env['username'] !== undefined && env['password'] !== undefined)) &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-infobip',
    target: 'Infobip SMS API v3',
    kind: 'account',
  });
  test('[sms-t157] sends one SMS through Infobip and answers its bulk id', async () => {
    attachFetch();
    const sms = SmsInfobip.configure(SMS_INFOBIP_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-infobip live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
