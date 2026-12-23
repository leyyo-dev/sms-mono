import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_MOBILDEV_CONFIG, SmsMobildev } from '@leyyo/sms-mobildev';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Mobildev when the account and the recipient are set:
// SMS_MOBILDEV_USERNAME, SMS_MOBILDEV_PASSWORD and SMS_MOBILDEV_TEST_TO (a Turkish number;
// SMS_MOBILDEV_FROM, a header of the account, is advised); the machine's IP must be allowed for
// the account. Skipped otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_MOBILDEV');
const isSet =
  env['username'] !== undefined && env['password'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-mobildev',
    target: 'Mobildev XML API',
    kind: 'account',
  });
  test('[sms-t158] reads the credits and sends one SMS through Mobildev', async () => {
    attachFetch();
    const sms = SmsMobildev.configure(SMS_MOBILDEV_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-mobildev live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
