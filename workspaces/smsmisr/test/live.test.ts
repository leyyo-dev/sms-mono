import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSMISR_CONFIG, SmsSmsmisr } from '@leyyo/sms-smsmisr';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMS Misr when the account, its sender and the recipient are set:
// SMS_SMSMISR_CLIENT_ID, SMS_SMSMISR_API_KEY, SMS_SMSMISR_FROM and SMS_SMSMISR_TEST_TO. Skipped
// otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSMISR');
const isSet = ['clientId', 'apiKey', 'from', 'testTo'].every((k) => env[k] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smsmisr',
    target: 'SMS Misr API v2',
    kind: 'account',
  });
  test('[sms-t1541] sends one real SMS through SMS Misr and answers its id', async () => {
    attachFetch();
    const sms = SmsSmsmisr.configure(SMS_SMSMISR_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsmisr live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
