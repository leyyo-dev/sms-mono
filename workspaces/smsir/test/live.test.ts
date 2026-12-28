import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSIR_CONFIG, SmsSmsir } from '@leyyo/sms-smsir';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMS.ir when the account and the recipient are set: SMS_SMSIR_API_KEY,
// SMS_SMSIR_LINE_NUMBER and SMS_SMSIR_TEST_TO. Skipped otherwise; it waits for an account. It
// prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSIR');
const isSet =
  env['apiKey'] !== undefined && env['lineNumber'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smsir',
    target: 'SMS.ir REST API v1',
    kind: 'account',
  });
  test('[sms-t1695] sends one real SMS through SMS.ir and answers its pack id', async () => {
    attachFetch();
    const sms = SmsSmsir.configure(SMS_SMSIR_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsir live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
