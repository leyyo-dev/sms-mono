import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_MOCEAN_CONFIG, SmsMocean } from '@leyyo/sms-mocean';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through MoceanSMS when the account, a sender and the recipient are all set:
// SMS_MOCEAN_API_TOKEN (or SMS_MOCEAN_API_KEY and SMS_MOCEAN_API_SECRET), SMS_MOCEAN_FROM and
// SMS_MOCEAN_TEST_TO. Skipped otherwise; it waits for an account. It prints nothing: no secret,
// no number.
const env = testTool.envOf('SMS_MOCEAN');
const hasCredentials =
  env['apiToken'] !== undefined || (env['apiKey'] !== undefined && env['apiSecret'] !== undefined);
const isSet = hasCredentials && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-mocean',
    target: 'MoceanSMS REST API 2',
    kind: 'account',
  });
  test('[sms-t705] sends one real SMS through MoceanSMS and answers its message id', async () => {
    attachFetch();
    const sms = SmsMocean.configure(SMS_MOCEAN_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-mocean live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
