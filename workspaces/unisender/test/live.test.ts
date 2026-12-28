import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_UNISENDER_CONFIG, SmsUnisender } from '@leyyo/sms-unisender';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Unisender when the key, the sender and the recipient are set:
// SMS_UNISENDER_API_KEY, SMS_UNISENDER_FROM and SMS_UNISENDER_TEST_TO. Skipped otherwise; it waits
// for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_UNISENDER');
const isSet =
  env['apiKey'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-unisender',
    target: 'Unisender HTTP API (sendSms)',
    kind: 'account',
  });
  test('[sms-t1670] sends one real SMS through Unisender and answers its id', async () => {
    attachFetch();
    const sms = SmsUnisender.configure(SMS_UNISENDER_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-unisender live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
