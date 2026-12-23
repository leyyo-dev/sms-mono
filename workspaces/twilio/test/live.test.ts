import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_TWILIO_CONFIG, SmsTwilio } from '@leyyo/sms-twilio';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Twilio when the account, a sender and the recipient are all set:
// SMS_TWILIO_ACCOUNT_SID, SMS_TWILIO_AUTH_TOKEN (or SMS_TWILIO_API_KEY_SID and
// SMS_TWILIO_API_KEY_SECRET), SMS_TWILIO_FROM (or SMS_TWILIO_MESSAGING_SERVICE_SID) and
// SMS_TWILIO_TEST_TO. Skipped otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_TWILIO');
const isSet =
  env['accountSid'] !== undefined &&
  (env['authToken'] !== undefined || env['apiKeySecret'] !== undefined) &&
  (env['from'] !== undefined || env['messagingServiceSid'] !== undefined) &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-twilio',
    target: 'Twilio Messaging API 2010-04-01',
    kind: 'account',
  });
  test('[sms-t230] sends one SMS through Twilio and answers its SID', async () => {
    attachFetch();
    const sms = SmsTwilio.configure(SMS_TWILIO_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-twilio live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
