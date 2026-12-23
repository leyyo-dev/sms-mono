import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_MSG91_CONFIG, SmsMsg91 } from '@leyyo/sms-msg91';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through MSG91 when the account, an approved template and the recipient are
// set: SMS_MSG91_AUTH_KEY, SMS_MSG91_TEST_TEMPLATE (a template id without variables) and
// SMS_MSG91_TEST_TO (SMS_MSG91_FROM is optional). Skipped otherwise; it waits for an account.
// It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_MSG91');
const isSet =
  env['authKey'] !== undefined && env['testTemplate'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-msg91',
    target: 'MSG91 Flow API v5',
    kind: 'account',
  });
  test('[sms-t757] sends one real SMS through MSG91 and answers its request id', async () => {
    attachFetch();
    const sms = SmsMsg91.configure(SMS_MSG91_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        template: { id: env['testTemplate'] ?? '' },
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
