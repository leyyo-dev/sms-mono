import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_CPSMS_CONFIG, SmsCpsms } from '@leyyo/sms-cpsms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through CPSMS.dk when the account and the recipient are set:
// SMS_CPSMS_USERNAME, SMS_CPSMS_API_KEY and SMS_CPSMS_TEST_TO (SMS_CPSMS_FROM optional: the
// account's default sender without it). Skipped otherwise; it waits for an account. It prints
// nothing: no secret, no number.
const env = testTool.envOf('SMS_CPSMS');
const isSet =
  env['username'] !== undefined && env['apiKey'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-cpsms',
    target: 'CPSMS.dk API v2',
    kind: 'account',
  });
  test('[sms-t1174] sends one real SMS through CPSMS.dk and answers the id of its reports', async () => {
    attachFetch();
    const sms = SmsCpsms.configure(SMS_CPSMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-cpsms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
