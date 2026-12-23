import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SKEBBY_CONFIG, SmsSkebby } from '@leyyo/sms-skebby';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Skebby when the account and the recipient are set:
// SMS_SKEBBY_USER_KEY and SMS_SKEBBY_ACCESS_TOKEN (or SMS_SKEBBY_USERNAME and
// SMS_SKEBBY_PASSWORD), SMS_SKEBBY_FROM (with Classic+) and SMS_SKEBBY_TEST_TO. Skipped otherwise;
// it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SKEBBY');
const hasKeys = env['userKey'] !== undefined && env['accessToken'] !== undefined;
const hasLogin = env['username'] !== undefined && env['password'] !== undefined;
const isSet = (hasKeys || hasLogin) && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-skebby',
    target: 'Skebby REST API v1.0',
    kind: 'account',
  });
  test('[sms-t931] sends one real SMS through Skebby and answers its order id', async () => {
    attachFetch();
    const sms = SmsSkebby.configure(SMS_SKEBBY_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-skebby live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
