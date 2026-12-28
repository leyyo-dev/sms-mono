import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSEAGLE_CONFIG, SmsSmseagle } from '@leyyo/sms-smseagle';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through an SMSEagle device when its address, its key and the recipient are
// set: SMS_SMSEAGLE_BASE_URL, SMS_SMSEAGLE_ACCESS_TOKEN and SMS_SMSEAGLE_TEST_TO. Skipped
// otherwise; it waits for a device. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SMSEAGLE');
const isSet = ['baseUrl', 'accessToken', 'testTo'].every((k) => env[k] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smseagle',
    target: 'SMSEagle API v2',
    kind: 'account',
  });
  test('[sms-t1493] sends one real SMS through an SMSEagle device and answers its id', async () => {
    attachFetch();
    const sms = SmsSmseagle.configure(SMS_SMSEAGLE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smseagle live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
