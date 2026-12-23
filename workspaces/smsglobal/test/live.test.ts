import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSGLOBAL_CONFIG, SmsSmsglobal } from '@leyyo/sms-smsglobal';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMSGlobal when the keys and the recipient are set:
// SMS_SMSGLOBAL_API_KEY, SMS_SMSGLOBAL_API_SECRET and SMS_SMSGLOBAL_TEST_TO (SMS_SMSGLOBAL_FROM is
// optional). Skipped otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSGLOBAL');
const isSet =
  env['apiKey'] !== undefined && env['apiSecret'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smsglobal',
    target: 'SMSGlobal REST API v2',
    kind: 'account',
  });
  test('[sms-t971] sends one real SMS through SMSGlobal and answers its id', async () => {
    attachFetch();
    const sms = SmsSmsglobal.configure(SMS_SMSGLOBAL_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsglobal live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
