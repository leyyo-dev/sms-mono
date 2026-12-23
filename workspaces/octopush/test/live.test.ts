import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_OCTOPUSH_CONFIG, SmsOctopush } from '@leyyo/sms-octopush';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Octopush when the account and the recipient are set:
// SMS_OCTOPUSH_LOGIN, SMS_OCTOPUSH_API_KEY and SMS_OCTOPUSH_TEST_TO (SMS_OCTOPUSH_FROM optional:
// the account's default sender without it). Skipped otherwise; it waits for an account. It prints
// nothing: no secret, no number.
const env = testTool.envOf('SMS_OCTOPUSH');
const isSet =
  env['login'] !== undefined && env['apiKey'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-octopush',
    target: 'Octopush SMS campaign API v1',
    kind: 'account',
  });
  test('[sms-t801] sends one real SMS through Octopush and answers the ticket of its campaign', async () => {
    attachFetch();
    const sms = SmsOctopush.configure(SMS_OCTOPUSH_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-octopush live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
