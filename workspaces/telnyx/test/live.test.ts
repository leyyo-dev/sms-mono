import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_TELNYX_CONFIG, SmsTelnyx } from '@leyyo/sms-telnyx';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Telnyx when the key, a sender and the recipient are all set:
// SMS_TELNYX_API_KEY, SMS_TELNYX_FROM (a number of the account) or
// SMS_TELNYX_MESSAGING_PROFILE_ID, and SMS_TELNYX_TEST_TO. Skipped otherwise. It prints nothing:
// no secret, no number.
const env = testTool.envOf('SMS_TELNYX');
const isSet =
  env['apiKey'] !== undefined &&
  (env['from'] !== undefined || env['messagingProfileId'] !== undefined) &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-telnyx',
    target: 'Telnyx Messaging API v2',
    kind: 'account',
  });
  test('[sms-t210] sends one SMS through Telnyx and answers its message id', async () => {
    attachFetch();
    const sms = SmsTelnyx.configure(SMS_TELNYX_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-telnyx live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
