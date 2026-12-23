import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSRU_CONFIG, SmsSmsru } from '@leyyo/sms-smsru';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMS.ru when the account and the recipient are set: SMS_SMSRU_API_ID
// and SMS_SMSRU_TEST_TO (SMS_SMSRU_FROM optional: the account's default sender without it).
// Skipped otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSRU');
const isSet = env['apiId'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({ package: '@leyyo/sms-smsru', target: 'SMS.ru HTTP API', kind: 'account' });
  test('[sms-t882] sends one real SMS through SMS.ru and answers its message id', async () => {
    attachFetch();
    const sms = SmsSmsru.configure(SMS_SMSRU_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsru live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
