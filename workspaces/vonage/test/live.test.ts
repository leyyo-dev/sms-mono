import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_VONAGE_CONFIG, SmsVonage } from '@leyyo/sms-vonage';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Vonage when the account, a sender and the recipient are all set:
// SMS_VONAGE_API_KEY, SMS_VONAGE_API_SECRET (or SMS_VONAGE_SIGNATURE_SECRET, with
// SMS_VONAGE_SIGNATURE_METHOD, for a signed send), SMS_VONAGE_FROM and SMS_VONAGE_TEST_TO. Skipped
// otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_VONAGE');
const isSet =
  env['apiKey'] !== undefined &&
  (env['apiSecret'] !== undefined || env['signatureSecret'] !== undefined) &&
  env['from'] !== undefined &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({ package: '@leyyo/sms-vonage', target: 'Vonage SMS API', kind: 'account' });
  test('[sms-t248] sends one SMS through Vonage and answers its message id', async () => {
    attachFetch();
    const sms = SmsVonage.configure(SMS_VONAGE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-vonage live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
