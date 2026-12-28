import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSPOH_CONFIG, SmsSmspoh } from '@leyyo/sms-smspoh';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMSPoh when the account and the recipient are set:
// SMS_SMSPOH_API_KEY, SMS_SMSPOH_API_SECRET, SMS_SMSPOH_FROM and
// SMS_SMSPOH_TEST_TO. Skipped otherwise; it waits for an account. It prints nothing: no secret,
// no number.
const env = testTool.envOf('SMS_SMSPOH');
const isSet = ['apiKey', 'apiSecret', 'from', 'testTo'].every((i) => env[i] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smspoh',
    target: 'SMSPoh API',
    kind: 'account',
  });
  test('[sms-t1756] sends one real SMS through SMSPoh', async () => {
    attachFetch();
    const sms = SmsSmspoh.configure(SMS_SMSPOH_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smspoh live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
