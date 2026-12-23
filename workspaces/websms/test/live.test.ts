import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_WEBSMS_CONFIG, SmsWebsms } from '@leyyo/sms-websms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through websms when the account and the recipient are set:
// SMS_WEBSMS_ACCESS_TOKEN (or SMS_WEBSMS_USERNAME and SMS_WEBSMS_PASSWORD) and
// SMS_WEBSMS_TEST_TO (SMS_WEBSMS_FROM and SMS_WEBSMS_BASE_URL optional). Skipped otherwise; it
// waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_WEBSMS');
const hasCredentials =
  env['accessToken'] !== undefined ||
  (env['username'] !== undefined && env['password'] !== undefined);
const isSet = hasCredentials && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-websms',
    target: 'websms REST API',
    kind: 'account',
  });
  test('[sms-t769] sends one real SMS through websms and answers its transfer id', async () => {
    attachFetch();
    const sms = SmsWebsms.configure(SMS_WEBSMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-websms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
