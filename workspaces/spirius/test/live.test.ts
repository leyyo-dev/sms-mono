import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SPIRIUS_CONFIG, SmsSpirius } from '@leyyo/sms-spirius';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Spirius when the account and the recipient are set:
// SMS_SPIRIUS_USERNAME, SMS_SPIRIUS_PASSWORD and SMS_SPIRIUS_TEST_TO (SMS_SPIRIUS_FROM and
// SMS_SPIRIUS_BASE_URL optional). Skipped otherwise; it waits for an account. It prints nothing:
// no secret, no number.
const env = testTool.envOf('SMS_SPIRIUS');
const isSet =
  env['username'] !== undefined && env['password'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-spirius',
    target: 'Spirius REST SMS API v1',
    kind: 'account',
  });
  test('[sms-t893] sends one real SMS through Spirius and answers its transaction id', async () => {
    attachFetch();
    const sms = SmsSpirius.configure(SMS_SPIRIUS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-spirius live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
