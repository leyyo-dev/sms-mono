import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_BANDWIDTH_CONFIG, SmsBandwidth } from '@leyyo/sms-bandwidth';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Bandwidth when the credentials, the account, the application, a
// sender and the recipient are all set: SMS_BANDWIDTH_CLIENT_ID, SMS_BANDWIDTH_CLIENT_SECRET,
// SMS_BANDWIDTH_ACCOUNT_ID, SMS_BANDWIDTH_APPLICATION_ID, SMS_BANDWIDTH_FROM (a number of the
// account) and SMS_BANDWIDTH_TEST_TO. Skipped otherwise; it waits for an account. It prints
// nothing: no secret, no number.
const env = testTool.envOf('SMS_BANDWIDTH');
const isSet =
  env['clientId'] !== undefined &&
  env['clientSecret'] !== undefined &&
  env['accountId'] !== undefined &&
  env['applicationId'] !== undefined &&
  env['from'] !== undefined &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-bandwidth',
    target: 'Bandwidth Messaging API v2',
    kind: 'account',
  });
  test('[sms-t838] sends one real SMS through Bandwidth and answers its message id', async () => {
    attachFetch();
    const sms = SmsBandwidth.configure(SMS_BANDWIDTH_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-bandwidth live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
