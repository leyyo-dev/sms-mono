import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_ESMS_CONFIG, SmsEsms } from '@leyyo/sms-esms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through eSMS when the account and the recipient are set: SMS_ESMS_API_KEY,
// SMS_ESMS_SECRET_KEY, SMS_ESMS_FROM (a brand name registered with eSMS) and SMS_ESMS_TEST_TO
// (SMS_ESMS_SANDBOX=true checks the request without sending it). Skipped otherwise; it waits for
// an account. The text must match a customer care template registered for the brand name. It
// prints nothing: no secret, no number.
const env = testTool.envOf('SMS_ESMS');
const isSet =
  env['apiKey'] !== undefined &&
  env['secretKey'] !== undefined &&
  env['from'] !== undefined &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-esms',
    target: 'eSMS customer care SMS API (SendMultipleMessage V4)',
    kind: 'account',
  });
  test('[sms-t905] sends one real SMS through eSMS and answers its SMSID', async () => {
    attachFetch();
    const sms = SmsEsms.configure(SMS_ESMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: env['testText'] ?? `leyyo sms-esms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
