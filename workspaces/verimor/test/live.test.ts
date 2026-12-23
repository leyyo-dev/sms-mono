import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_VERIMOR_CONFIG, SmsVerimor } from '@leyyo/sms-verimor';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Verimor when the account and the recipient are set:
// SMS_VERIMOR_USERNAME, SMS_VERIMOR_PASSWORD and SMS_VERIMOR_TEST_TO (SMS_VERIMOR_FROM optional:
// the account's first header without it); the machine's IP must be allowed in the account's SMS
// settings. Skipped otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_VERIMOR');
const isSet =
  env['username'] !== undefined && env['password'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-verimor',
    target: 'Verimor SMS API v2',
    kind: 'account',
  });
  test('[sms-t239] sends one SMS through Verimor and answers its campaign id', async () => {
    attachFetch();
    const sms = SmsVerimor.configure(SMS_VERIMOR_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-verimor live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
