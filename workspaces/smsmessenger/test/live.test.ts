import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSMESSENGER_CONFIG, SmsSmsmessenger } from '@leyyo/sms-smsmessenger';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMSMessenger when the account and the recipient are set:
// SMS_SMSMESSENGER_EMAIL, SMS_SMSMESSENGER_API_TOKEN and SMS_SMSMESSENGER_TEST_TO.
// Skipped otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSMESSENGER');
const isSet = ['email', 'apiToken', 'testTo'].every((k) => env[k] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smsmessenger',
    target: 'SMSMessenger REST API v1',
    kind: 'account',
  });
  test('[sms-t1559] sends one real SMS through SMSMessenger and answers its id', async () => {
    attachFetch();
    const sms = SmsSmsmessenger.configure(SMS_SMSMESSENGER_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsmessenger live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
