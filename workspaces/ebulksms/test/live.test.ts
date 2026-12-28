import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_EBULKSMS_CONFIG, SmsEbulksms } from '@leyyo/sms-ebulksms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through EbulkSMS when the credentials, the sender and the recipient are set:
// SMS_EBULKSMS_USERNAME, SMS_EBULKSMS_API_KEY, SMS_EBULKSMS_FROM and SMS_EBULKSMS_TEST_TO.
// Skipped otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_EBULKSMS');
const isSet = ['username', 'apiKey', 'from', 'testTo'].every((k) => env[k] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-ebulksms',
    target: 'EbulkSMS JSON API',
    kind: 'account',
  });
  test('[sms-t1800] sends one real SMS through EbulkSMS and answers its id', async () => {
    attachFetch();
    const sms = SmsEbulksms.configure(SMS_EBULKSMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-ebulksms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
