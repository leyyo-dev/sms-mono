import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSAPI_CONFIG, SmsSmsapi } from '@leyyo/sms-smsapi';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMSAPI when the account and the recipient are set: SMS_SMSAPI_TOKEN
// and SMS_SMSAPI_TEST_TO (SMS_SMSAPI_FROM optional: SMSAPI's `Test` without it;
// SMS_SMSAPI_BASE_URL=https://api.smsapi.pl for an account of smsapi.pl). Skipped otherwise; it
// waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSAPI');
const isSet = env['token'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smsapi',
    target: 'SMSAPI HTTP API (sms.do)',
    kind: 'account',
  });
  test('[sms-t733] sends one real SMS through SMSAPI and answers its message id', async () => {
    attachFetch();
    const sms = SmsSmsapi.configure(SMS_SMSAPI_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsapi live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
