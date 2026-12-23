import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_CLICKSEND_CONFIG, SmsClicksend } from '@leyyo/sms-clicksend';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through ClickSend when the account and the recipient are set:
// SMS_CLICKSEND_USERNAME, SMS_CLICKSEND_API_KEY and SMS_CLICKSEND_TEST_TO (SMS_CLICKSEND_FROM is
// optional). Skipped otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_CLICKSEND');
const isSet =
  env['username'] !== undefined && env['apiKey'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-clicksend',
    target: 'ClickSend REST API v3',
    kind: 'account',
  });
  test('[sms-t128] sends one SMS through ClickSend and answers its message id', async () => {
    attachFetch();
    const sms = SmsClicksend.configure(SMS_CLICKSEND_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-clicksend live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
