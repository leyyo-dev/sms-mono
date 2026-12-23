import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_OVH_CONFIG, SmsOvh } from '@leyyo/sms-ovh';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through OVHcloud when the token, the account and the recipient are set:
// SMS_OVH_APPLICATION_KEY, SMS_OVH_APPLICATION_SECRET, SMS_OVH_CONSUMER_KEY,
// SMS_OVH_SERVICE_NAME and SMS_OVH_TEST_TO (SMS_OVH_REGION, SMS_OVH_LOGIN, SMS_OVH_FROM and
// SMS_OVH_CAN_REPLY are optional). Skipped otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_OVH');
const isSet =
  env['applicationKey'] !== undefined &&
  env['applicationSecret'] !== undefined &&
  env['consumerKey'] !== undefined &&
  env['serviceName'] !== undefined &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-ovh',
    target: 'OVHcloud SMS API 1.0',
    kind: 'account',
  });
  test('[sms-t745] sends one real SMS through OVHcloud and answers its id', async () => {
    attachFetch();
    const sms = SmsOvh.configure(SMS_OVH_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-ovh live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
