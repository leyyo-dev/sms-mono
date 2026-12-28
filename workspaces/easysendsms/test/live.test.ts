import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_EASYSENDSMS_CONFIG, SmsEasysendsms } from '@leyyo/sms-easysendsms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through EasySendSMS when the account, the sender and the recipient are set:
// SMS_EASYSENDSMS_API_KEY, SMS_EASYSENDSMS_FROM and SMS_EASYSENDSMS_TEST_TO. Skipped otherwise; it
// waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_EASYSENDSMS');
const isSet =
  env['apiKey'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-easysendsms',
    target: 'EasySendSMS REST API v1',
    kind: 'account',
  });
  test('[sms-t1446] sends one real SMS through EasySendSMS and answers its message id', async () => {
    attachFetch();
    const sms = SmsEasysendsms.configure(SMS_EASYSENDSMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-easysendsms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
