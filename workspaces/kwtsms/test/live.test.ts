import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_KWTSMS_CONFIG, SmsKwtsms } from '@leyyo/sms-kwtsms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through kwtSMS when the account, the sender and the recipient are set:
// SMS_KWTSMS_USERNAME, SMS_KWTSMS_PASSWORD, SMS_KWTSMS_FROM and SMS_KWTSMS_TEST_TO. Skipped
// otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_KWTSMS');
const isSet = ['username', 'password', 'from', 'testTo'].every((i) => env[i] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-kwtsms',
    target: 'kwtSMS API',
    kind: 'account',
  });
  test('[sms-t1467] sends one real SMS through kwtSMS and answers its msg-id', async () => {
    attachFetch();
    const sms = SmsKwtsms.configure(SMS_KWTSMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-kwtsms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
