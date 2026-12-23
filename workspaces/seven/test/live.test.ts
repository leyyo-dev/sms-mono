import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SEVEN_CONFIG, SmsSeven } from '@leyyo/sms-seven';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through seven.io when the account and the recipient are set:
// SMS_SEVEN_API_KEY and SMS_SEVEN_TEST_TO (SMS_SEVEN_FROM optional: the account's default sender
// without it). Skipped otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SEVEN');
const isSet = env['apiKey'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-seven',
    target: 'seven.io SMS API',
    kind: 'account',
  });
  test('[sms-t855] sends one real SMS through seven.io and answers its message id', async () => {
    attachFetch();
    const sms = SmsSeven.configure(SMS_SEVEN_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-seven live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
