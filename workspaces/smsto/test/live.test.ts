import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSTO_CONFIG, SmsSmsto } from '@leyyo/sms-smsto';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMS.to when the key and the recipient are set: SMS_SMSTO_API_KEY
// and SMS_SMSTO_TEST_TO (SMS_SMSTO_FROM optional, the account's default sender without it).
// Skipped otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSTO');
const isSet = env['apiKey'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({ package: '@leyyo/sms-smsto', target: 'SMS.to SMS API', kind: 'account' });
  test('[sms-t679] sends one real SMS through SMS.to and answers its message id', async () => {
    attachFetch();
    const sms = SmsSmsto.configure(SMS_SMSTO_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsto live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
