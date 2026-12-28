import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_KAVENEGAR_CONFIG, SmsKavenegar } from '@leyyo/sms-kavenegar';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Kavenegar when the account and the recipient are set:
// SMS_KAVENEGAR_API_KEY and SMS_KAVENEGAR_TEST_TO. Skipped otherwise; it waits for an account. It
// prints nothing: no secret, no number.
const env = testTool.envOf('SMS_KAVENEGAR');
const isSet = env['apiKey'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-kavenegar',
    target: 'Kavenegar REST API',
    kind: 'account',
  });
  test('[sms-t1214] sends one real SMS through Kavenegar and answers its messageid', async () => {
    attachFetch();
    const sms = SmsKavenegar.configure(SMS_KAVENEGAR_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-kavenegar live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
