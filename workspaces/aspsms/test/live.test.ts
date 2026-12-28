import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_ASPSMS_CONFIG, SmsAspsms } from '@leyyo/sms-aspsms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through ASPSMS when the account, the sender and the recipient are set:
// SMS_ASPSMS_USER_KEY, SMS_ASPSMS_PASSWORD, SMS_ASPSMS_FROM and SMS_ASPSMS_TEST_TO. Skipped
// otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_ASPSMS');
const isSet =
  env['userKey'] !== undefined &&
  env['password'] !== undefined &&
  env['from'] !== undefined &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-aspsms',
    target: 'ASPSMS JSON API',
    kind: 'account',
  });
  test('[sms-t1154] sends one real SMS through ASPSMS and answers the id of its reports', async () => {
    attachFetch();
    const sms = SmsAspsms.configure(SMS_ASPSMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-aspsms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
