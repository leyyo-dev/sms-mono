import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SENDSMS_CONFIG, SmsSendsms } from '@leyyo/sms-sendsms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SendSMS when the account, its sender and the recipient are set:
// SMS_SENDSMS_API_KEY, SMS_SENDSMS_FROM and SMS_SENDSMS_TEST_TO. Skipped otherwise; it waits for an
// account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SENDSMS');
const isSet = ['apiKey', 'from', 'testTo'].every((k) => env[k] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-sendsms',
    target: 'sendSMS Hub REST API',
    kind: 'account',
  });
  test('[sms-t1382] sends one real SMS through SendSMS and answers its id', async () => {
    attachFetch();
    const sms = SmsSendsms.configure(SMS_SENDSMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-sendsms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
