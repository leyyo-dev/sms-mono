import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSMASIVOS_CONFIG, SmsSmsmasivos } from '@leyyo/sms-smsmasivos';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMS Masivos when the key and the recipient (a Mexican number) are set:
// SMS_SMSMASIVOS_API_KEY and SMS_SMSMASIVOS_TEST_TO (SMS_SMSMASIVOS_FROM optional: a contracted
// sender; SMS_SMSMASIVOS_SANDBOX=true delivers nothing). Skipped otherwise; it waits for an account.
// It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSMASIVOS');
const isSet = ['apiKey', 'testTo'].every((k) => env[k] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smsmasivos',
    target: 'SMS Masivos HTTP API',
    kind: 'account',
  });
  test('[sms-t1782] sends one real SMS through SMS Masivos and answers its reference', async () => {
    attachFetch();
    const sms = SmsSmsmasivos.configure(SMS_SMSMASIVOS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsmasivos live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
