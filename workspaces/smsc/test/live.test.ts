import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSC_CONFIG, SmsSmsc } from '@leyyo/sms-smsc';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMSC when the credentials and the recipient are set:
// SMS_SMSC_API_KEY (or SMS_SMSC_LOGIN and SMS_SMSC_PASSWORD) and SMS_SMSC_TEST_TO. Skipped
// otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSC');
const isSet =
  (env['apiKey'] !== undefined || (env['login'] !== undefined && env['password'] !== undefined)) &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smsc',
    target: 'SMSC HTTP API',
    kind: 'account',
  });
  test('[sms-t1391] sends one real SMS through SMSC and answers its id', async () => {
    attachFetch();
    const sms = SmsSmsc.configure(SMS_SMSC_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsc live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
